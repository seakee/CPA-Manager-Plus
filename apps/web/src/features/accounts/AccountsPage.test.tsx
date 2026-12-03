import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { isValidElement, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { DropdownMenu } from '@/components/ui/DropdownMenu';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { ProviderStatusBar } from '@/components/providers/ProviderStatusBar';
import {
  ANTIGRAVITY_CONFIG,
  CLAUDE_CONFIG,
  CODEX_CONFIG,
  CODEX_SUMMARY_CONFIG,
  META_CONFIG,
  XAI_CONFIG,
} from '@/components/quota';
import {
  accountQuotaSnapshotApi,
  type ApiCallResult,
  type ConsumeCodexResetCreditResult,
} from '@/services/api';
import type {
  AuthFileItem,
  CodexQuotaState,
  CodexRateLimitResetCredit,
  MetaQuotaData,
  OAuthModelAliasEntry,
} from '@/types';
import type {
  AccountActionCandidatesResponse,
  AccountQuotaSnapshotWriteEntry,
  CodexInspectionResult,
  CodexInspectionRun,
  QuotaCooldownInfo,
  UsageHeaderSnapshot,
} from '@/services/api/usageService';
import { copyToClipboard } from '@/utils/clipboard';
import {
  buildQuotaCredentialIdentity,
  getQuotaCredentialStoreKey,
} from '@/utils/quota/credentialScope';
import {
  getAuthFilePatchTarget,
  getAuthFileSelectionKey,
} from '@/features/authFiles/model/credentialStatus';
import type { AuthFilesCredentialMutation } from '@/features/authFiles/hooks/useAuthFilesData';
import {
  clearAccountCredentialEvidenceBoundaryStateCache,
  saveAccountCredentialEvidenceBoundaryState,
} from './model/accountCredentialEvidenceStorage';
import { createCredentialInspectionSnapshotScopeKey } from './hooks/useCredentialInspectionSnapshot';
import { createCodexInspectionConnectionFingerprint } from '@/features/monitoring/codexInspection';
import type { AccountCredentialEvidenceBoundary } from './model/accountCredentialEvidence';
import {
  clearAccountCredentialMutationMarkersForTests,
  createAccountCredentialMutationBaseline,
  listAccountCredentialMutationMarkers,
  recordAccountCredentialMutationMarker,
} from './model/accountCredentialMutationMarker';
import {
  CODEX_RATE_LIMIT_RESET_CREDITS_URL,
  acquireCodexResetCreditLock,
  buildCodexResetCreditLockKey,
  clearCodexResetCreditAuditEntriesForTests,
  getCodexResetCreditAuditEntries,
  getCodexResetPendingIntent,
  isCodexResetCreditLocked,
  recordCodexResetPendingIntent,
  resetCodexResetCreditLocksForTests,
  type CodexQuotaData,
} from '@/utils/quota';
import { buildKimiQuotaRows } from '@/utils/quota/builders';
import type {
  CredentialInspectionSnapshot,
  CredentialInspectionTarget,
} from '@/features/monitoring/model/credentialInspectionSnapshot';
import type { CodexReauthTarget } from '@/features/oauth/codexReauthModel';
import { AccountDiagnosticsTab } from './components/accountDetail/AccountDiagnosticsTab';
import { AccountModelsTab } from './components/accountDetail/AccountModelsTab';
import { AccountOverviewTab } from './components/accountDetail/AccountOverviewTab';
import { AccountQuotaTab } from './components/accountDetail/AccountQuotaTab';
import { QuotaWindowCard } from './components/QuotaWindowCard';
import { IconChartLine, IconRefreshCw, IconTrendingUp } from '@/components/ui/icons';
import { formatQuotaResetTimestamp, formatQuotaResetDisplay, formatQuotaResetRelative } from './model/accountsPagePresentation';
import { buildAccountQuotaDisplayWindow } from './model/accountQuotaDisplayWindows';
import type { AccountQuotaDisplayWindow } from './model/accountQuotaDisplayWindows';
import {
  completeAccountOAuthReauthSession,
  readAccountOAuthReauthSessionId,
} from './model/accountReauthSession';
import {
  clearPendingAccountDirectReauthsForTests,
  listPendingAccountDirectReauths,
} from './model/accountDirectReauth';
import { useUsageHeaderSnapshotStore } from '@/stores/useUsageHeaderSnapshotStore';
import { publishAccountCredentialMutationRevision } from '@/stores';
import { AccountsPage } from './AccountsPage';

type AnalyticsRequestForTest = {
  from_ms?: number;
  to_ms?: number;
  filters?: {
    auth_files?: string[];
    auth_indices?: string[];
  };
  include?: {
    events_page?: unknown;
    summary?: boolean;
    summary_profile?: 'full' | 'compact';
    summary_percentiles?: boolean;
    recent_failures?: number;
    account_stats?: boolean;
  };
};

type AnalyticsResponseForTest = {
  generated_at_ms: number;
  granularity: string;
  summary?: {
    total_calls: number;
    success_calls: number;
    failure_calls: number;
    success_rate: number;
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
    total_cost: number;
    p95_latency_ms?: number | null;
  };
  recent_failures?: Array<{
    timestamp_ms: number;
    model: string;
    fail_status_code?: number | null;
    fail_summary?: string;
    header_error_kind?: string;
    header_error_code?: string;
  }>;
  events?: {
    items: Array<Record<string, unknown>>;
    next_before_ms: number;
    next_before_id?: number;
    has_more: boolean;
    total_count?: number;
  };
  account_stats?: unknown[];
  timeline?: unknown[];
};

type HeaderSnapshotsResponseForTest = {
  generated_at_ms: number;
  from_ms: number;
  to_ms: number;
  items: UsageHeaderSnapshot[];
};

type AccountHistoryResponseForTest = {
  generated_at_ms: number;
  checkpoint: {
    last_event_id: number;
    latest_id: number;
    pending: boolean;
    processed: number;
  };
  items: Array<{
    row_key: string;
    account_key: string;
    matched: boolean;
    total_requests: number;
    success_calls: number;
    failure_calls: number;
    total_tokens: number;
    total_cost: number;
    success_rate: number | null;
    first_seen_ms: number | null;
    last_seen_ms: number | null;
    latest_request?: {
      timestamp_ms: number;
      failed: boolean;
      fail_status_code?: number | null;
      fail_summary?: string;
      header_error_kind?: string;
      header_error_code?: string;
      header_trace_id?: string;
    } | null;
    recent_requests?: Array<{
      timestamp_ms: number;
      failed: boolean;
      fail_status_code?: number | null;
      fail_summary?: string;
      header_error_kind?: string;
      header_error_code?: string;
      header_trace_id?: string;
    }>;
    sync_status: string;
  }>;
};

type AccountHistoryRequestForTest = {
  accounts: unknown[];
  catch_up?: boolean;
};

type AccountWindowUsageResponseForTest = {
  generated_at_ms: number;
  items: Array<{
    row_key: string;
    window_key: string;
    from_ms: number;
    to_ms: number;
    matched: boolean;
    total_requests: number;
    success_calls: number;
    failure_calls: number;
    total_tokens: number;
    total_cost: number;
    success_rate: number | null;
    last_seen_ms: number | null;
    sync_status: string;
  }>;
};

type AccountWindowUsageTargetItemForTest = {
  request_key: string;
  row_key: string;
  window_key: string;
  provider_window_id: string;
  period: string;
  from_ms: number;
  to_ms: number;
  [key: string]: unknown;
};

type AccountWindowUsageRequestForTest = {
  windows: AccountWindowUsageTargetItemForTest[];
};

const makeCodexFile = (name: string, authIndex: string, account: string): AuthFileItem =>
  ({
    name,
    type: 'codex',
    provider: 'codex',
    authIndex,
    account,
    priority: 0,
    disabled: false,
  }) as AuthFileItem;

const CODEX_MAIN_MODEL = 'gpt-5.6-sol';
const CODEX_MAIN_SCOPE = { kind: 'family', key: 'codex_main', complete: true } as const;

const makeCodexQuotaData = (
  resetCreditsAvailableCount: number | null = null,
  credits: CodexRateLimitResetCredit[] = []
): CodexQuotaData => ({
  planType: 'plus',
  windows: [],
  quotaInventoryObserved: true,
  subscriptionActiveUntil: null,
  rateLimitResetCreditsAvailableCount: resetCreditsAvailableCount,
  rateLimitResetCredits: credits,
  rateLimitResetCreditsError: null,
});

const makeMetaQuotaData = (overrides: Partial<MetaQuotaData> = {}): MetaQuotaData => ({
  windows: [
    {
      id: 'window',
      usedPercent: 15,
      resetAtMs: Date.now() + 3600_000,
      resetAccuracy: 'exact',
      limitWindowSeconds: 3600,
      quotaProgressObservedAtMs: Date.now(),
    },
    {
      id: 'weekly',
      usedPercent: 10,
      resetAtMs: Date.now() + 7 * 86400_000,
      resetAccuracy: 'exact',
      limitWindowSeconds: null,
      quotaProgressObservedAtMs: Date.now(),
    },
  ],
  observedAtMs: Date.now(),
  plan: 'Meta Pro',
  isSubscriptionActive: true,
  quotaInventoryObserved: true,
  ...overrides,
});

const makeCodexQuotaWindow = (
  overrides: Partial<CodexQuotaState['windows'][number]> = {}
): CodexQuotaState['windows'][number] => ({
  id: 'five-hour',
  label: 'Five hours',
  usedPercent: 20,
  resetLabel: 'later',
  resetAtMs: Date.now() + 6 * 60 * 60 * 1000,
  resetAccuracy: 'exact',
  limitWindowSeconds: 5 * 60 * 60,
  modelScope: CODEX_MAIN_SCOPE,
  ...overrides,
});

const buildCredentialScopedQuotaRecord = <TState extends object>(
  file: AuthFileItem,
  state: TState
) => ({
  [getQuotaCredentialStoreKey(file)]: {
    ...state,
    ...buildQuotaCredentialIdentity(file),
  },
});

const makeAnalyticsEvent = (
  overrides: Partial<Record<string, unknown>>
): Record<string, unknown> => ({
  request_id: 'req-1',
  event_hash: 'event-1',
  timestamp_ms: 1,
  model: 'gpt-5',
  endpoint: '/v1/chat/completions',
  method: 'POST',
  path: '/v1/chat/completions',
  auth_index: 'auth-1',
  source: 'codex.json',
  source_hash: 'source-hash',
  api_key_hash: 'api-key-hash',
  account_snapshot: 'codex@example.com',
  auth_label_snapshot: 'codex@example.com',
  auth_file_snapshot: 'codex.json',
  auth_provider_snapshot: 'codex',
  input_tokens: 10,
  output_tokens: 5,
  cached_tokens: 0,
  cache_read_tokens: 0,
  cache_creation_tokens: 0,
  reasoning_tokens: 0,
  total_tokens: 15,
  latency_ms: 120,
  failed: false,
  ...overrides,
});

const makeEventsResponse = (event: Record<string, unknown>): AnalyticsResponseForTest => ({
  generated_at_ms: 1,
  granularity: 'day',
  events: {
    items: [event],
    next_before_ms: 0,
    has_more: false,
  },
});

const makeEmptyAnalyticsResponse = (): AnalyticsResponseForTest => ({
  generated_at_ms: 1,
  granularity: 'day',
  account_stats: [],
  timeline: [],
});

const defaultGetAnalytics = async (
  _base: string,
  _key: string | undefined,
  request: unknown
): Promise<AnalyticsResponseForTest> => {
  const include = (request as AnalyticsRequestForTest).include;
  if (include?.events_page) {
    return makeEventsResponse(makeAnalyticsEvent({}));
  }
  return makeEmptyAnalyticsResponse();
};

const makeAccountHistoryResponse = (
  items: AccountHistoryResponseForTest['items']
): AccountHistoryResponseForTest => ({
  generated_at_ms: 1,
  checkpoint: {
    last_event_id: 1,
    latest_id: 1,
    pending: false,
    processed: 0,
  },
  items,
});

const { mocks } = vi.hoisted(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;

  const codexFile = {
    name: 'codex.json',
    type: 'codex',
    provider: 'codex',
    authIndex: 'auth-1',
    account: 'codex@example.com',
    priority: 0,
    disabled: false,
  } as AuthFileItem;

  return {
    mocks: {
      files: [codexFile] as AuthFileItem[],
      useRealAuthFilesData: false,
      authFilesList: vi.fn<() => Promise<{ files: AuthFileItem[] }>>(),
      authFilesLookup: vi.fn<() => Promise<AuthFileItem[]>>(async () => []),
      authFilesSetStatus: vi.fn<
        (...args: unknown[]) => Promise<{ status: string; disabled: boolean; mutationScope?: 'credential' | 'source-file' }>
      >(async () => {
        throw new Error('Unexpected status mutation in read-only test');
      }),
      authFilesPatchFields: vi.fn(async () => {
        throw new Error('Unexpected field patch in read-only test');
      }),
      authFilesLoading: false,
      selectedFiles: new Set<string>(),
      selectionCount: 0,
      batchFieldsUpdating: false,
      configurationDirty: false,
      configurationSaving: false,
      configurationEnabledCalls: [] as boolean[],
      configurationSourceMemberCounts: [] as number[],
      configurationReset: vi.fn(),
      configurationReload: vi.fn(async () => undefined),
      configurationSave: vi.fn(async () => undefined),
      allowNextNavigation: vi.fn(),
      allowNavigationTo: vi.fn(),
      lastUnsavedGuardOptions: null as null | {
        enabled?: boolean;
        shouldBlock: boolean | ((args: Record<string, unknown>) => boolean);
        onConfirmNavigation?: () => boolean | void | Promise<boolean | void>;
      },
      location: { pathname: '/accounts', search: '' },
      apiBase: 'http://cpa-a.local:8317',
      connectionStatus: 'connected' as 'connected' | 'disconnected' | 'connecting' | 'error',
      managementKey: 'manager-key',
      navigate: vi.fn(),
      showNotification: vi.fn(),
      showConfirmation: vi.fn(),
      hideConfirmation: vi.fn(),
      loadFiles: vi.fn<
        (options?: {
          throwOnError?: boolean;
          silent?: boolean;
        }) => Promise<AuthFileItem[] | undefined>
      >(async () => undefined),
      lastAuthFilesDataOptions: null as null | {
        connectionFingerprint?: string | null;
        onCredentialMutation?: (mutation: AuthFilesCredentialMutation) => void;
      },
      toggleSelect: vi.fn(),
      selectAllVisible: vi.fn(),
      invertVisibleSelection: vi.fn(),
      deselectAll: vi.fn(),
      batchPatchFields: vi.fn(async () => ({ success: 1, failed: 0, failedNames: [] })),
      batchSetStatus: vi.fn(async () => undefined),
      consumeResetCredit: vi.fn(
        async (
          _file?: AuthFileItem,
          params?: { creditId: string; redeemRequestId: string }
        ): Promise<ConsumeCodexResetCreditResult> => ({
          statusCode: 200,
          outcome: 'reset',
          code: 'reset',
          redeemRequestId: params?.redeemRequestId ?? 'mock-redeem-req-1',
          requestedCreditId: params?.creditId ?? 'default-cred',
          consumedCreditId: params?.creditId ?? 'default-cred',
          consumedCreditMismatch: false,
          windowsReset: 2,
        })
      ),
      createCodexRedeemRequestId: vi.fn(() => 'mock-redeem-req-1'),
      resetQuota: vi.fn(async () => ({ status: 'ok', auth_index: 'auth-1', models: [] })),
      recoverQuotaCooldown: vi.fn(async () => ({ recovered: true })),
      apiRequest: vi.fn(
        async (
          _call?: {
            url?: string;
            authIndex?: string;
            method?: string;
            header?: Record<string, string>;
          },
          _options?: unknown
        ): Promise<ApiCallResult> => ({
          statusCode: 200,
          hasStatusCode: true,
          header: {},
          body: {},
          bodyText: '{}',
        })
      ),
      batchDownload: vi.fn(async () => undefined),
      batchDelete: vi.fn(),
      handleDelete: vi.fn(),
      handleDownload: vi.fn(async () => undefined),
      handleCredentialRefresh: vi.fn(async () => undefined),
      showModels: vi.fn(async () => undefined),
      refreshModels: vi.fn(async () => undefined),
      invalidateModels: vi.fn(),
      loadExcluded: vi.fn(async () => undefined),
      loadModelAlias: vi.fn(async () => undefined),
      oauthExcluded: {} as Record<string, string[]>,
      oauthModelAlias: {} as Record<string, OAuthModelAliasEntry[]>,
      listCodexInspectionRuns: vi.fn(
        async (): Promise<{ items: CodexInspectionRun[] }> => ({
          items: [],
        })
      ),
      getCodexInspectionRun: vi.fn(
        async (): Promise<{
          run: CodexInspectionRun | null;
          results: CodexInspectionResult[];
        }> => ({ run: null, results: [] })
      ),
      getActiveQuotaCooldowns: vi.fn(async (): Promise<QuotaCooldownInfo[]> => []),
      listAccountActionCandidates: vi.fn(
        async (): Promise<AccountActionCandidatesResponse> => ({
          items: [],
          pendingCount: 0,
        })
      ),
      getAnalytics: vi.fn(
        async (_base: string, _key: string | undefined, _request: unknown): Promise<unknown> => ({
          generated_at_ms: 1,
          granularity: 'day',
          account_stats: [],
          timeline: [],
        })
      ),
      getHeaderSnapshots: vi.fn(
        async (): Promise<HeaderSnapshotsResponseForTest> => ({
          generated_at_ms: 1,
          from_ms: 0,
          to_ms: 1,
          items: [],
        })
      ),
      getAccountHistory: vi.fn(
        async (
          _base: string,
          _managementKey: string | undefined,
          _request: AccountHistoryRequestForTest,
          _signal?: AbortSignal
        ): Promise<AccountHistoryResponseForTest> => ({
          generated_at_ms: 1,
          checkpoint: {
            last_event_id: 1,
            latest_id: 1,
            pending: false,
            processed: 0,
          },
          items: [],
        })
      ),
      getAccountWindowUsage: vi.fn(
        async (
          _base: string,
          _managementKey: string | undefined,
          _request: AccountWindowUsageRequestForTest
        ): Promise<AccountWindowUsageResponseForTest> => ({
          generated_at_ms: 1,
          items: [],
        })
      ),
      panelFeatureAvailability: {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: false,
        serverCodexInspectionAvailable: false,
      },
      lastExcludedEditorProps: null as null | {
        open: boolean;
        provider?: string;
        requestScope: { apiBase: string; managementKey: string };
        onClose: () => void;
      },
      lastAliasEditorProps: null as null | {
        open: boolean;
        provider?: string;
        requestScope: { apiBase: string; managementKey: string };
        onClose: () => void;
      },
      lastCodexReauthProps: null as null | {
        open: boolean;
        target: CodexReauthTarget | null;
        requestScope?: { apiBase: string; managementKey: string };
        onClose: () => void;
        onSuccess?: () => void | Promise<void>;
      },
      localInspection: null as null | Record<string, unknown>,
      lastHealthWorkspaceProps: null as null | {
        mode: 'local' | 'server';
        onModeChange: (mode: 'local' | 'server') => void;
        onSnapshotChange: (snapshot: CredentialInspectionSnapshot) => void;
        onCredentialsChanged: (
          target?: CodexReauthTarget | null,
          snapshot?: CredentialInspectionSnapshot | null
        ) => void | Promise<void>;
        onCodexReauthStart?: (target: CodexReauthTarget) => boolean | void;
        onOpenCredential: (target: CredentialInspectionTarget) => void;
      },
      quotaState: {
        antigravityQuota: {},
        claudeQuota: {},
        codexQuota: {},
        devinQuota: {},
        kimiQuota: {},
        metaQuota: {},
        xaiQuota: {},
        setAntigravityQuota: vi.fn(),
        setClaudeQuota: vi.fn(),
        setCodexQuota: vi.fn(),
        setDevinQuota: vi.fn(),
        setKimiQuota: vi.fn(),
        setMetaQuota: vi.fn(),
        setXaiQuota: vi.fn(),
      },
      t: (key: string, options?: Record<string, unknown>) => {
        if (key === 'auth_files.codex_plan_filter_unknown') return 'Unknown plan';
        if (!options) return key;
        const parts: string[] = [];
        if (typeof options.name === 'string') parts.push(options.name);
        if (typeof options.count === 'number') parts.push(String(options.count));
        if (typeof options.success === 'number') parts.push(String(options.success));
        if (typeof options.total === 'number') parts.push(String(options.total));
        if (typeof options.message === 'string') parts.push(options.message);
        if (typeof options.requests === 'string') parts.push(options.requests);
        if (typeof options.tokens === 'string') parts.push(options.tokens);
        if (typeof options.cost === 'string') parts.push(options.cost);
        if (typeof options.rate === 'string') parts.push(options.rate);
        if (typeof options.days === 'number') parts.push(String(options.days));
        return parts.length > 0 ? `${key}:${parts.join(':')}` : key;
      },
      quotaDisplayWindowsOverride: null as AccountQuotaDisplayWindow[] | null,
      language: 'en',
    },
  };
});

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: mocks.t,
    i18n: { language: mocks.language || 'en' },
  }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => mocks.location,
}));

vi.mock('@/hooks/useHeaderRefresh', () => ({
  useHeaderRefresh: () => {},
}));

vi.mock('@/hooks/usePanelFeatureAvailability', () => ({
  usePanelFeatureAvailability: () => mocks.panelFeatureAvailability,
}));

vi.mock('@/hooks/useUnsavedChangesGuard', () => ({
  useUnsavedChangesGuard: (options: {
    enabled?: boolean;
    shouldBlock: boolean | ((args: Record<string, unknown>) => boolean);
    onConfirmNavigation?: () => boolean | void | Promise<boolean | void>;
  }) => {
    mocks.lastUnsavedGuardOptions = options;
    return {
      allowNextNavigation: mocks.allowNextNavigation,
      allowNavigationTo: mocks.allowNavigationTo,
    };
  },
}));
vi.mock('@/features/authFiles/hooks/useAuthFilesData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/authFiles/hooks/useAuthFilesData')>();
  const useMockAuthFilesData = (
    options: {
      connectionFingerprint?: string | null;
      onCredentialMutation?: (mutation: AuthFilesCredentialMutation) => void;
    } = {}
  ) => {
    mocks.lastAuthFilesDataOptions = options;
    return {
      files: mocks.files,
      selectedFiles: mocks.selectedFiles,
      selectionCount: mocks.selectionCount,
      loading: mocks.authFilesLoading,
      initialLoading: mocks.authFilesLoading && mocks.files.length === 0,
      hasLoaded: mocks.files.length > 0 || !mocks.authFilesLoading,
      error: '',
      uploading: false,
      authJsonPasteSaving: false,
      deleting: null,
      batchFieldsUpdating: mocks.batchFieldsUpdating,
      fileInputRef: { current: null },
      loadFiles: mocks.loadFiles,
      handleUploadClick: vi.fn(),
      handleFileChange: vi.fn(),
      savePastedAuthJson: vi.fn(async () => 'saved.json'),
      handleDelete: mocks.handleDelete,
      handleDownload: mocks.handleDownload,
      handleCredentialRefresh: mocks.handleCredentialRefresh,
      credentialRefreshing: {},
      toggleSelect: mocks.toggleSelect,
      selectAllVisible: mocks.selectAllVisible,
      invertVisibleSelection: mocks.invertVisibleSelection,
      deselectAll: mocks.deselectAll,
      batchDownload: mocks.batchDownload,
      batchSetStatus: mocks.batchSetStatus,
      batchPatchFields: mocks.batchPatchFields,
      batchDelete: mocks.batchDelete,
    };
  };
  return {
    useAuthFilesData: (options: Parameters<typeof actual.useAuthFilesData>[0]) =>
      (mocks.useRealAuthFilesData ? actual.useAuthFilesData : useMockAuthFilesData)(options),
  };
});

vi.mock('@/features/authFiles/hooks/useAuthFilesOauth', () => ({
  useAuthFilesOauth: () => ({
    excluded: mocks.oauthExcluded,
    excludedError: 'ready',
    modelAlias: mocks.oauthModelAlias,
    modelAliasError: 'ready',
    allProviderModels: {},
    providerList: ['codex'],
    loadExcluded: mocks.loadExcluded,
    loadModelAlias: mocks.loadModelAlias,
    deleteExcluded: vi.fn(),
    deleteModelAlias: vi.fn(),
    handleMappingUpdate: vi.fn(async () => undefined),
    handleDeleteLink: vi.fn(),
    handleToggleFork: vi.fn(async () => undefined),
    handleRenameAlias: vi.fn(async () => undefined),
    handleDeleteAlias: vi.fn(),
  }),
}));
vi.mock('@/features/accounts/model/accountQuotaDisplayWindows', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/accounts/model/accountQuotaDisplayWindows')>();
  return {
    ...actual,
    buildAccountQuotaDisplayWindows: (
      row: Parameters<typeof actual.buildAccountQuotaDisplayWindows>[0],
      options: Parameters<typeof actual.buildAccountQuotaDisplayWindows>[1]
    ) => mocks.quotaDisplayWindowsOverride ?? actual.buildAccountQuotaDisplayWindows(row, options),
  };
});

vi.mock('@/features/authFiles/hooks/useAuthFilesModels', () => ({
  useAuthFilesModels: () => ({
    modelsLoading: false,
    modelsRefreshing: false,
    modelsList: [],
    modelDefinitions: [],
    modelDefinitionsLoading: false,
    modelDefinitionsError: null,
    modelsFileName: '',
    modelsFileType: '',
    modelsSelectionKey: getAuthFileSelectionKey(mocks.files[0]),
    modelsError: null,
    showModels: mocks.showModels,
    refreshModels: mocks.refreshModels,
    invalidateModels: mocks.invalidateModels,
  }),
}));

vi.mock('@/features/authFiles/hooks/useAuthFileConfigurationEditor', () => ({
  useAuthFileConfigurationEditor: (options: {
    enabled: boolean;
    file: AuthFileItem | null;
    sourceMemberCount?: number;
  }) => {
    mocks.configurationEnabledCalls.push(options.enabled);
    mocks.configurationSourceMemberCounts.push(options.sourceMemberCount ?? 0);
    const draft = {
      prefix: '',
      proxyUrl: '',
      priority: '',
      weight: '',
      note: '',
      headersText: '',
      excludedModelsText: '',
      disableCooling: 'inherit' as const,
      requestRetry: '',
      websockets: false,
      xaiRoutingMode: 'grok-build' as const,
      baseUrl: '',
      cloakMode: '',
      cloakStrictMode: false,
      cloakSensitiveWordsText: '',
      cloakCacheUserId: false,
      toolPrefixDisabled: false,
    };
    return {
      state:
        options.enabled && options.file
          ? {
              authFile: options.file,
              fileName: options.file.name,
              loading: false,
              saving: mocks.configurationSaving,
              error: '',
              record: { type: options.file.type ?? options.file.provider ?? 'codex' },
              recordIndex: null,
              providerKey: String(options.file.type ?? options.file.provider ?? 'codex'),
              originalDraft: draft,
              draft,
            }
          : null,
      draft: options.enabled && options.file ? draft : null,
      errors: {},
      dirty: mocks.configurationDirty,
      canSave: mocks.configurationDirty && !mocks.configurationSaving,
      rawDataText: '{}',
      sourceMemberCount: options.sourceMemberCount ?? 0,
      sharedSourceReadOnly: false,
      updateField: vi.fn(),
      reset: () => {
        mocks.configurationDirty = false;
        mocks.configurationReset();
      },
      reload: mocks.configurationReload,
      save: mocks.configurationSave,
    };
  },
}));

vi.mock('@/features/monitoring/components/CredentialHealthInspectionWorkspace', () => ({
  CredentialHealthInspectionWorkspace: (props: {
    mode: 'local' | 'server';
    onModeChange: (mode: 'local' | 'server') => void;
    onSnapshotChange: (snapshot: CredentialInspectionSnapshot) => void;
    onCredentialsChanged: (
      target?: CodexReauthTarget | null,
      snapshot?: CredentialInspectionSnapshot | null
    ) => void | Promise<void>;
    onCodexReauthStart?: (target: CodexReauthTarget) => boolean | void;
    onOpenCredential: (target: CredentialInspectionTarget) => void;
  }) => {
    mocks.lastHealthWorkspaceProps = props;
    return <div data-testid="credential-health-workspace">credential-health:{props.mode}</div>;
  },
}));

vi.mock('@/features/monitoring/codexInspection', () => ({
  createCodexInspectionConnectionFingerprint: (apiBase: string, managementKey: string) =>
    `${apiBase}:${managementKey}`,
  loadCodexInspectionLastRun: () => mocks.localInspection,
}));

vi.mock('@/features/authFiles/components/AuthJsonPasteModal', () => ({
  AuthJsonPasteModal: () => null,
}));

vi.mock('@/features/authFiles/components/OAuthExcludedCard', () => ({
  OAuthExcludedCard: (props: { onAdd: () => void; onEdit: (provider: string) => void }) => (
    <div>
      <button type="button" onClick={props.onAdd}>
        oauth-excluded-add
      </button>
      <button type="button" onClick={() => props.onEdit('codex')}>
        oauth-excluded-edit
      </button>
    </div>
  ),
}));

vi.mock('@/features/authFiles/components/OAuthModelAliasCard', () => ({
  OAuthModelAliasCard: (props: {
    onAdd: () => void;
    onEditProvider: (provider: string) => void;
  }) => (
    <div>
      <button type="button" onClick={props.onAdd}>
        oauth-alias-add
      </button>
      <button type="button" onClick={() => props.onEditProvider('codex')}>
        oauth-alias-edit
      </button>
    </div>
  ),
}));

vi.mock('@/features/authFiles/components/OAuthEditorModals', () => ({
  OAuthExcludedEditorModal: (props: {
    open: boolean;
    provider?: string;
    requestScope: { apiBase: string; managementKey: string };
    onClose: () => void;
  }) => {
    mocks.lastExcludedEditorProps = props;
    return props.open ? <div>oauth-excluded-editor-open</div> : null;
  },
  OAuthModelAliasEditorModal: (props: {
    open: boolean;
    provider?: string;
    requestScope: { apiBase: string; managementKey: string };
    onClose: () => void;
  }) => {
    mocks.lastAliasEditorProps = props;
    return props.open ? <div>oauth-alias-editor-open</div> : null;
  },
}));

vi.mock('@/features/oauth/CodexReauthDialog', () => ({
  CodexReauthDialog: (props: {
    open: boolean;
    target: CodexReauthTarget | null;
    requestScope?: { apiBase: string; managementKey: string };
    onClose: () => void;
    onSuccess?: () => void | Promise<void>;
  }) => {
    mocks.lastCodexReauthProps = props;
    return props.open ? <div data-codex-reauth-open="true" /> : null;
  },
}));

vi.mock('@/services/api/apiCall', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api/apiCall')>();
  return {
    ...actual,
    apiCallApi: {
      request: mocks.apiRequest,
    },
  };
});

vi.mock('@/services/api', () => ({
  apiCallApi: {
    request: mocks.apiRequest,
  },
  accountQuotaSnapshotApi: {
    write: vi.fn(async (_base, _managementKey, entries: unknown[]) => ({
      observed_at_ms: Date.now(),
      items: entries.map(() => ({})),
    })),
    query: vi.fn(
      async (_base, _managementKey, accounts: Array<{ row_key: string; provider: string }>) => ({
        generated_at_ms: Date.now(),
        items: accounts.map((account) => ({
          row_key: account.row_key,
          account_key: account.row_key,
          provider: account.provider,
          windows: [],
        })),
      })
    ),
  },
  monitoringAnalyticsApi: {
    getAnalytics: mocks.getAnalytics,
    getHeaderSnapshots: mocks.getHeaderSnapshots,
    getAccountHistory: mocks.getAccountHistory,
    getAccountWindowUsage: mocks.getAccountWindowUsage,
  },
  usageServiceApi: {
    listCodexInspectionRuns: mocks.listCodexInspectionRuns,
    getCodexInspectionRun: mocks.getCodexInspectionRun,
    getActiveQuotaCooldowns: mocks.getActiveQuotaCooldowns,
    recoverQuotaCooldown: mocks.recoverQuotaCooldown,
    listAccountActionCandidates: mocks.listAccountActionCandidates,
  },
  authFilesApi: {
    list: mocks.authFilesList,
    lookup: mocks.authFilesLookup,
    setStatus: mocks.authFilesSetStatus,
    setStatusWithFallback: mocks.authFilesSetStatus,
    setStatusWithPluginSourceFallback: mocks.authFilesSetStatus,
    setVerifiedSourceFileStatus: mocks.authFilesSetStatus,
    patchFields: mocks.authFilesPatchFields,
    patchFieldsWithPluginSourceFallback: mocks.authFilesPatchFields,
    patchFieldsForAuthIndexes: mocks.authFilesPatchFields,
    resetQuota: mocks.resetQuota,
  },
  consumeCodexRateLimitResetCredit: mocks.consumeResetCredit,
  createCodexRedeemRequestId: mocks.createCodexRedeemRequestId,
}));

vi.mock('@/services/api/usageService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/api/usageService')>();
  return {
    ...actual,
    monitoringAnalyticsApi: {
      ...actual.monitoringAnalyticsApi,
      getHeaderSnapshots: mocks.getHeaderSnapshots,
    },
  };
});

vi.mock('@/stores', () => ({
  captureQuotaCacheGeneration: () => 0,
  isQuotaCacheGenerationCurrent: () => true,
  publishAccountCredentialMutationRevision: vi.fn(),
  commitIfQuotaCacheCurrent: (_generation: number, commit: () => void) => {
    commit();
    return true;
  },
  useNotificationStore: (
    selector?: (state: {
      showNotification: typeof mocks.showNotification;
      showConfirmation: typeof mocks.showConfirmation;
      hideConfirmation: typeof mocks.hideConfirmation;
    }) => unknown
  ) => {
    const state = {
      showNotification: mocks.showNotification,
      showConfirmation: mocks.showConfirmation,
      hideConfirmation: mocks.hideConfirmation,
    };
    return selector ? selector(state) : state;
  },
  useAuthStore: (
    selector: (state: {
      apiBase: string;
      connectionStatus: 'connected' | 'disconnected' | 'connecting' | 'error';
      managementKey: string;
    }) => unknown
  ) =>
    selector({
      apiBase: mocks.apiBase,
      connectionStatus: mocks.connectionStatus,
      managementKey: mocks.managementKey,
    }),
  useQuotaStore: (
    selector: (state: {
      antigravityQuota: Record<string, never>;
      claudeQuota: Record<string, never>;
      codexQuota: Record<string, never>;
      devinQuota: Record<string, never>;
      kimiQuota: Record<string, never>;
      metaQuota: Record<string, never>;
      xaiQuota: Record<string, never>;
      setAntigravityQuota: () => void;
      setClaudeQuota: () => void;
      setCodexQuota: () => void;
      setDevinQuota: () => void;
      setKimiQuota: () => void;
      setMetaQuota: () => void;
      setXaiQuota: () => void;
    }) => unknown
  ) => selector(mocks.quotaState as Parameters<typeof selector>[0]),
  useThemeStore: (selector: (state: { resolvedTheme: 'light' | 'dark' }) => unknown) =>
    selector({ resolvedTheme: 'light' }),
}));

vi.mock('@/utils/clipboard', () => ({
  copyToClipboard: vi.fn(async () => true),
}));

const readText = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(readText).join('');
  if (isValidElement<{ children?: unknown }>(value)) return readText(value.props.children);
  if (value && typeof value === 'object' && 'children' in value) {
    return readText((value as { children?: unknown }).children);
  }
  return '';
};

const findQuotaBarByWindow = (card: ReactTestInstance, windowKey: string) => {
  const quotaWindow = card.findByProps({ 'data-account-quota-window': windowKey });
  const bar = quotaWindow.findAll(
    (node) =>
      typeof node.props.className === 'string' &&
      node.props.className.includes('quotaBar') &&
      !node.props.className.includes('quotaTrack')
  )[0];
  if (!bar) throw new Error(`Quota bar not found: ${windowKey}`);
  return bar;
};

const findButtonByText = (renderer: ReactTestRenderer, text: string) => {
  const button = renderer.root
    .findAllByType(Button)
    .find((node) => readText(node.props.children).includes(text));
  if (!button) throw new Error(`Button not found: ${text}`);
  return button;
};

const findHostButtonByText = (renderer: ReactTestRenderer, text: string) => {
  const button = renderer.root
    .findAll((node) => node.type === 'button')
    .find((node) => readText(node.props.children).includes(text));
  if (!button) throw new Error(`Host button not found: ${text}`);
  return button;
};

const openCodexQuotaTab = async (renderer: ReactTestRenderer, fileName: string) => {
  await act(async () => {
    findDetailButtonByName(renderer, fileName).props.onClick();
  });
  await flushPromises();
  await act(async () => {
    findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
  });
  await flushPromises();
};

const applyCodexQuotaCommits = (): Record<string, CodexQuotaState> => {
  let states = mocks.quotaState.codexQuota as Record<string, CodexQuotaState>;
  mocks.quotaState.setCodexQuota.mock.calls.forEach((call) => {
    const updater = call[0] as (
      prev: Record<string, CodexQuotaState>
    ) => Record<string, CodexQuotaState>;
    if (typeof updater === 'function') states = updater(states);
  });
  return states;
};

const findLoadingSpinners = (node: ReactTestInstance) =>
  node.findAll(
    (candidate) =>
      typeof candidate.props.className === 'string' &&
      candidate.props.className.split(/\s+/).includes('loading-spinner')
  );

const findHostButtonByAriaLabel = (renderer: ReactTestRenderer, label: string) => {
  const button = renderer.root
    .findAll((node) => node.type === 'button')
    .find((node) => node.props['aria-label'] === label);
  if (!button) throw new Error(`Host button not found: ${label}`);
  return button;
};

const findBatchMoreItem = (renderer: ReactTestRenderer, key: string) => {
  const batchMoreMenu = renderer.root
    .findAllByType(DropdownMenu)
    .find((node) => node.props.ariaLabel === 'accounts.batch_more');
  const item = batchMoreMenu?.props.items.find((entry: { key?: string }) => entry.key === key);
  if (!item || item.type === 'divider') throw new Error(`Batch menu item not found: ${key}`);
  return item;
};

const findDrawerMoreItem = (renderer: ReactTestRenderer, key: string) => {
  const drawerMoreMenu = renderer.root
    .findAllByType(DropdownMenu)
    .find((node) => node.props.ariaLabel === 'accounts.drawer_more_actions');
  const item = drawerMoreMenu?.props.items.find((entry: { key?: string }) => entry.key === key);
  if (!item || item.type === 'divider') throw new Error(`Drawer menu item not found: ${key}`);
  return item;
};

const findInputByAriaLabel = (renderer: ReactTestRenderer, label: string) => {
  const input = renderer.root
    .findAll((node) => node.type === 'input')
    .find((node) => node.props['aria-label'] === label);
  if (!input) throw new Error(`Input not found: ${label}`);
  return input;
};

const mountedAccountsRenderers = new Set<ReactTestRenderer>();

const renderAccountsPage = async () => {
  let renderer: ReactTestRenderer | null = null;
  await act(async () => {
    renderer = create(<AccountsPage />);
    await Promise.resolve();
  });
  mountedAccountsRenderers.add(renderer!);
  return renderer!;
};

const findDetailButtonByName = (renderer: ReactTestRenderer, fileName: string) => {
  const button = renderer.root
    .findAll((node) => node.type === 'button')
    .find((node) => node.props['aria-label'] === `accounts.open_detail:${fileName}`);
  if (!button) throw new Error(`Detail button not found: ${fileName}`);
  return button;
};

const findAccountCardByKey = (renderer: ReactTestRenderer, selectionKey: string) =>
  renderer.root.findByProps({ 'data-account-card': selectionKey });

const findAccountCardButtonByAriaLabel = (
  renderer: ReactTestRenderer,
  selectionKey: string,
  label: string
) => {
  const card = findAccountCardByKey(renderer, selectionKey);
  const button = card
    .findAll((node) => node.type === 'button')
    .find((node) => node.props['aria-label'] === label);
  if (!button) throw new Error(`Card button not found: ${label}`);
  return button;
};

const findAccountDetailRegion = (
  renderer: ReactTestRenderer,
  selectionKey: string,
  kind: 'history' | 'quota'
) => {
  const region = findAccountCardByKey(renderer, selectionKey).findAll(
    (node) => node.props['data-account-detail-region'] === kind
  )[0];
  if (!region) throw new Error(`Account detail region not found: ${kind}`);
  return region;
};

const findGridQuotaRegion = (renderer: ReactTestRenderer, selectionKey: string) => {
  const region = findAccountCardByKey(renderer, selectionKey).findAll(
    (node) =>
      node.props.role === 'button' &&
      node.findAll((child) => typeof child.props['data-account-quota-window'] === 'string')
        .length > 0
  )[0];
  if (!region) throw new Error('Grid quota region not found');
  return region;
};

const findAccountCardInputByAriaLabel = (
  renderer: ReactTestRenderer,
  selectionKey: string,
  label: string
) => {
  const card = findAccountCardByKey(renderer, selectionKey);
  const input = card
    .findAll((node) => node.type === 'input')
    .find((node) => node.props['aria-label'] === label);
  if (!input) throw new Error(`Card input not found: ${label}`);
  return input;
};

const getAccountTableRowTexts = (renderer: ReactTestRenderer) => {
  const table = renderer.root.findByType('table');
  const body = table.findByType('tbody');
  return body.findAllByType('tr').map((row) => readText(row));
};

const getAccountListItemTexts = (renderer: ReactTestRenderer) => {
  const cards = renderer.root.findAll(
    (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
  );
  if (cards.length > 0) return cards.map((row) => readText(row));
  return getAccountTableRowTexts(renderer);
};

const getAccountCardText = (renderer: ReactTestRenderer, selectionKey: string) =>
  readText(findAccountCardByKey(renderer, selectionKey));

const treeText = (renderer: ReactTestRenderer) => readText(renderer.toJSON());

const findAncestorByType = (node: ReactTestInstance, type: string): ReactTestInstance => {
  let current = node.parent;
  while (current) {
    if (current.type === type) return current;
    current = current.parent;
  }
  throw new Error(`Ancestor not found: ${type}`);
};

const createDeferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, reject, resolve };
};

const makeResetCredit = (id: string): CodexRateLimitResetCredit => ({
  id,
  status: 'available',
  grantedAt: new Date(Date.now() - 60_000).toISOString(),
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
});

const makeLiveRawResetCredit = (
  id: string,
  overrides: Partial<{
    reset_type: string;
    status: string;
    granted_at: string;
    expires_at: string;
    account_id: string;
    redeemed_at: string;
    redeem_started_at: string;
  }> = {}
) => ({
  id,
  reset_type: 'codex_rate_limits',
  status: 'available',
  granted_at: new Date(Date.now() - 60_000).toISOString(),
  expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  ...overrides,
});

const makeInspectionSnapshot = (
  files: AuthFileItem[],
  results: Array<Partial<CodexInspectionResult>>,
  completedAtMs = 2_000
): CredentialInspectionSnapshot => ({
  source: 'server',
  completedAtMs,
  runs: [],
  results: results.map((overrides, index) => {
    const file = files[index] ?? files[0];
    return {
      id: index + 1,
      runId: 1,
      accountKey: getAuthFileSelectionKey(file),
      fileName: file.name,
      displayAccount: String(file.account ?? file.name),
      runtimeId: typeof file.id === 'string' ? file.id : undefined,
      accountSnapshot: String(file.account ?? ''),
      authIndex: String(file.authIndex ?? ''),
      provider: 'codex',
      disabled: Boolean(file.disabled),
      action: 'keep',
      actionReason: '',
      actionStatus: 'none',
      statusCode: 200,
      usedPercent: 30,
      isQuota: false,
      createdAtMs: completedAtMs,
      inspectionSource: 'server',
      ...overrides,
    };
  }),
});

const installCodexQuotaStoreMutationMock = () => {
  mocks.quotaState.setCodexQuota.mockImplementation(
    (
      update:
        | Record<string, CodexQuotaState>
        | ((current: Record<string, CodexQuotaState>) => Record<string, CodexQuotaState>)
    ) => {
      const current = mocks.quotaState.codexQuota as Record<string, CodexQuotaState>;
      mocks.quotaState.codexQuota = typeof update === 'function' ? update(current) : update;
    }
  );
};

const flushPromises = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const runCodexReauthSuccessAndCaptureError = async (): Promise<unknown> => {
  const onSuccess = mocks.lastCodexReauthProps?.onSuccess;
  if (!onSuccess) throw new Error('Codex re-login success callback not found');
  let caught: unknown;
  await act(async () => {
    try {
      await onSuccess();
    } catch (error) {
      caught = error;
    }
  });
  return caught;
};

const runInspectionCodexReauth = async (target: CodexReauthTarget): Promise<void> => {
  expect(mocks.lastHealthWorkspaceProps?.onCodexReauthStart?.(target)).not.toBe(false);
  await mocks.lastHealthWorkspaceProps?.onCredentialsChanged(target);
};

describe('AccountsPage replacement flows', () => {
  afterEach(async () => {
    const restoreWindow = typeof window === 'undefined';
    if (restoreWindow) {
      vi.stubGlobal('window', {
        addEventListener: () => {},
        removeEventListener: () => {},
      });
    }
    await act(async () => {
      mountedAccountsRenderers.forEach((renderer) => renderer.unmount());
    });
    mountedAccountsRenderers.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    clearAccountCredentialEvidenceBoundaryStateCache();
    clearAccountCredentialMutationMarkersForTests();
    clearPendingAccountDirectReauthsForTests();
    resetCodexResetCreditLocksForTests();
    clearCodexResetCreditAuditEntriesForTests();
    mocks.createCodexRedeemRequestId.mockReset();
    mocks.createCodexRedeemRequestId.mockReturnValue('mock-redeem-req-1');
    if (typeof window !== 'undefined') {
      window.localStorage.clear();
      window.sessionStorage?.clear();
      window.location.hash = '';
    }
    mocks.files = [makeCodexFile('codex.json', 'auth-1', 'codex@example.com')];
    mocks.useRealAuthFilesData = false;
    mocks.authFilesList.mockReset().mockImplementation(async () => ({ files: mocks.files }));
    mocks.authFilesLookup.mockReset();
    mocks.authFilesLookup.mockResolvedValue([]);
    mocks.authFilesSetStatus.mockReset();
    mocks.authFilesSetStatus.mockImplementation(async () => {
      throw new Error('Unexpected status mutation in read-only test');
    });
    mocks.authFilesPatchFields.mockReset();
    mocks.authFilesPatchFields.mockImplementation(async () => {
      throw new Error('Unexpected field patch in read-only test');
    });
    mocks.authFilesLoading = false;
    useUsageHeaderSnapshotStore.setState({
      scopeKey: '',
      items: [],
      generatedAtMs: 0,
      loadedAtMs: 0,
      contentRevision: '',
    });
    mocks.language = 'en';
    mocks.selectedFiles = new Set<string>();
    mocks.selectionCount = 0;
    mocks.batchFieldsUpdating = false;
    mocks.configurationDirty = false;
    mocks.configurationSaving = false;
    mocks.configurationEnabledCalls = [];
    mocks.configurationSourceMemberCounts = [];
    mocks.configurationReset.mockClear();
    mocks.configurationReload.mockClear();
    mocks.configurationSave.mockClear();
    mocks.allowNextNavigation.mockClear();
    mocks.allowNavigationTo.mockClear();
    mocks.lastUnsavedGuardOptions = null;
    mocks.location = { pathname: '/accounts', search: '' };
    mocks.apiBase = 'http://cpa-a.local:8317';
    mocks.connectionStatus = 'connected';
    mocks.managementKey = 'manager-key';
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    mocks.navigate.mockClear();
    mocks.showNotification.mockClear();
    mocks.showConfirmation.mockClear();
    mocks.hideConfirmation.mockClear();
    vi.mocked(publishAccountCredentialMutationRevision).mockClear();
    mocks.toggleSelect.mockClear();
    mocks.selectAllVisible.mockClear();
    mocks.invertVisibleSelection.mockClear();
    mocks.deselectAll.mockClear();
    mocks.batchSetStatus.mockClear();
    mocks.batchPatchFields.mockClear();
    mocks.recoverQuotaCooldown.mockReset().mockResolvedValue({ recovered: true });
    mocks.consumeResetCredit.mockReset();
    mocks.consumeResetCredit.mockImplementation(
      async (
        _file?: AuthFileItem,
        params?: { creditId: string; redeemRequestId: string }
      ): Promise<ConsumeCodexResetCreditResult> => ({
        statusCode: 200,
        outcome: 'reset',
        code: 'reset',
        redeemRequestId: params?.redeemRequestId ?? 'mock-redeem-req-1',
        requestedCreditId: params?.creditId ?? 'default-cred',
        consumedCreditId: params?.creditId ?? 'default-cred',
        consumedCreditMismatch: false,
        windowsReset: 2,
      })
    );
    mocks.resetQuota.mockReset().mockResolvedValue({ status: 'ok', auth_index: 'auth-1', models: [] });
    mocks.apiRequest.mockClear();
    mocks.apiRequest.mockImplementation(async (call?: { url?: string }): Promise<ApiCallResult> => {
      if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
        const defaultCredit = makeLiveRawResetCredit('default-cred');
        return {
          statusCode: 200,
          hasStatusCode: true,
          header: {},
          body: {
            available_count: 1,
            credits: [defaultCredit],
          },
          bodyText: JSON.stringify({ available_count: 1, credits: [defaultCredit] }),
        };
      }
      return {
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: {},
        bodyText: '{}',
      };
    });
    mocks.batchDelete.mockClear();
    mocks.handleDelete.mockClear();
    mocks.handleDownload.mockClear();
    mocks.handleCredentialRefresh.mockClear();
    mocks.showModels.mockClear();
    mocks.refreshModels.mockClear();
    mocks.invalidateModels.mockClear();
    vi.mocked(copyToClipboard).mockClear();
    vi.mocked(copyToClipboard).mockResolvedValue(true);
    mocks.getAnalytics.mockReset();
    mocks.getAnalytics.mockImplementation(defaultGetAnalytics);
    mocks.getHeaderSnapshots.mockReset();
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 1,
      from_ms: 0,
      to_ms: 1,
      items: [],
    });
    mocks.getAccountHistory.mockReset();
    mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([]));
    mocks.getAccountWindowUsage.mockReset();
    mocks.getAccountWindowUsage.mockResolvedValue({ generated_at_ms: 1, items: [] });
    vi.mocked(accountQuotaSnapshotApi.write).mockReset();
    vi.mocked(accountQuotaSnapshotApi.write).mockImplementation(
      async (_base, _managementKey, entries) => ({
        observed_at_ms: Date.now(),
        items: entries.map((entry) => ({
          row_key: entry.row_key,
          account_key: entry.row_key ?? 'account-key',
          provider: entry.provider,
          inserted_count: entry.windows.length,
        })),
      })
    );
    vi.mocked(accountQuotaSnapshotApi.query).mockReset();
    vi.mocked(accountQuotaSnapshotApi.query).mockImplementation(
      async (_base, _managementKey, accounts) => ({
        generated_at_ms: Date.now(),
        items: accounts.map((account) => ({
          row_key: account.row_key,
          account_key: account.row_key,
          provider: account.provider,
          windows: [],
        })),
      })
    );
    mocks.listCodexInspectionRuns.mockReset();
    mocks.listCodexInspectionRuns.mockResolvedValue({ items: [] });
    mocks.getCodexInspectionRun.mockReset();
    mocks.getCodexInspectionRun.mockResolvedValue({ run: null, results: [] });
    mocks.getActiveQuotaCooldowns.mockReset();
    mocks.getActiveQuotaCooldowns.mockResolvedValue([]);
    mocks.listAccountActionCandidates.mockReset();
    mocks.listAccountActionCandidates.mockResolvedValue({ items: [], pendingCount: 0 });
    mocks.quotaState.antigravityQuota = {};
    mocks.quotaState.claudeQuota = {};
    mocks.quotaState.codexQuota = {};
    mocks.quotaState.devinQuota = {};
    mocks.quotaState.kimiQuota = {};
    mocks.quotaState.metaQuota = {};
    mocks.quotaState.xaiQuota = {};
    mocks.quotaDisplayWindowsOverride = null;
    mocks.quotaState.setAntigravityQuota.mockReset();
    mocks.quotaState.setClaudeQuota.mockReset();
    mocks.quotaState.setCodexQuota.mockReset();
    mocks.quotaState.setDevinQuota.mockReset();
    mocks.quotaState.setKimiQuota.mockReset();
    mocks.quotaState.setMetaQuota.mockReset();
    mocks.quotaState.setXaiQuota.mockReset();
    mocks.loadFiles.mockReset();
    mocks.loadFiles.mockImplementation(async () => mocks.files);
    mocks.lastAuthFilesDataOptions = null;
    mocks.loadExcluded.mockClear();
    mocks.loadModelAlias.mockClear();
    mocks.oauthExcluded = {};
    mocks.oauthModelAlias = {};
    mocks.lastExcludedEditorProps = null;
    mocks.lastAliasEditorProps = null;
    mocks.lastCodexReauthProps = null;
    mocks.lastHealthWorkspaceProps = null;
    mocks.localInspection = null;
  });

  it('keeps credential cards mounted during a refresh with existing files', async () => {
    const renderer = await renderAccountsPage();
    const before = renderer.toJSON();
    expect(JSON.stringify(before)).toContain('codex.json');
    mocks.authFilesLoading = true;
    await act(async () => {
      renderer.update(<AccountsPage />);
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('codex.json');
    expect(findLoadingSpinners(renderer.root)).toHaveLength(0);
    await act(async () => {
      renderer.unmount();
    });
  });

  it('opens OAuth editors inline instead of navigating to auth-files routes', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_oauth').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'oauth-excluded-add').props.onClick();
    });

    expect(mocks.navigate).not.toHaveBeenCalledWith(
      expect.stringContaining('/auth-files/oauth-excluded'),
      expect.anything()
    );
    expect(mocks.lastExcludedEditorProps?.open).toBe(true);
    expect(mocks.lastExcludedEditorProps?.provider).toBe('');
    expect(mocks.lastExcludedEditorProps?.requestScope).toEqual({
      apiBase: 'http://cpa-a.local:8317',
      managementKey: 'manager-key',
    });

    await act(async () => {
      findHostButtonByText(renderer, 'oauth-alias-edit').props.onClick();
    });

    expect(mocks.navigate).not.toHaveBeenCalledWith(
      expect.stringContaining('/auth-files/oauth-model-alias'),
      expect.anything()
    );
    expect(mocks.lastAliasEditorProps?.open).toBe(true);
    expect(mocks.lastAliasEditorProps?.provider).toBe('codex');
    expect(mocks.lastAliasEditorProps?.requestScope).toEqual({
      apiBase: 'http://cpa-a.local:8317',
      managementKey: 'manager-key',
    });
  });

  it.each([
    ['excluded', 'oauth-excluded-add'],
    ['alias', 'oauth-alias-add'],
  ] as const)('closes the %s editor when the CPA connection changes', async (editor, trigger) => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_oauth').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, trigger).props.onClick();
    });
    const readEditorProps = () =>
      editor === 'excluded' ? mocks.lastExcludedEditorProps : mocks.lastAliasEditorProps;
    expect(readEditorProps()?.open).toBe(true);

    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(readEditorProps()?.open).toBe(false);
    expect(readEditorProps()?.requestScope).toEqual({
      apiBase: 'http://cpa-b.local:8317',
      managementKey: 'manager-key',
    });
  });

  it('closes Codex re-login and publishes the new CPA scope when the connection changes', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      errorStatus: 401,
      statusCode: 401,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });

    expect(mocks.lastCodexReauthProps?.open).toBe(true);
    expect(mocks.lastCodexReauthProps?.requestScope).toEqual({
      apiBase: 'http://cpa-a.local:8317',
      managementKey: 'manager-key',
    });

    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.lastCodexReauthProps?.open).toBe(false);
    expect(mocks.lastCodexReauthProps?.requestScope).toEqual({
      apiBase: 'http://cpa-b.local:8317',
      managementKey: 'manager-key',
    });
  });

  it('keeps a direct re-login pending after a credential reload failure and retries it manually', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      account_id: 'space-codex',
      status: 'error',
      statusMessage: 'token_expired',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles
      .mockRejectedValueOnce(new Error('temporary auth-file list failure'))
      .mockImplementationOnce(async () => {
        mocks.files = [
          { ...file, status: 'ready', statusMessage: '', last_refresh: 3_000, modified: 3_100 },
        ] as AuthFileItem[];
        return mocks.files;
      });

    expect(await runCodexReauthSuccessAndCaptureError()).toEqual(
      new Error('temporary auth-file list failure')
    );
    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toHaveLength(1);

    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();

    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toEqual([]);
    expect(getAccountCardText(renderer, selectionKey)).not.toContain('accounts.health_reauth');
  });

  it('creates a persisted recovery boundary for a confirmed re-login with stale raw 401 evidence', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const reloadedFile = {
      ...file,
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [reloadedFile];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(getAccountCardText(renderer, selectionKey)).not.toContain('accounts.health_reauth');
    expect(getAccountCardText(renderer, selectionKey)).not.toContain('accounts.health_available');

    await act(async () => {
      renderer.unmount();
    });
    mountedAccountsRenderers.delete(renderer);

    const remountedRenderer = await renderAccountsPage();
    await flushPromises();
    expect(getAccountCardText(remountedRenderer, selectionKey)).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('keeps an older exhausted quota while clearing an unknown-time quota 401 after re-login', async () => {
    const file = {
      ...makeCodexFile('quota-auth.codex.json', 'auth-1', 'quota-auth@example.com'),
      account_id: 'space-quota-auth',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const reloadedFile = {
      ...file,
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    const quota = {
      status: 'error' as const,
      windows: [
        makeCodexQuotaWindow({
          id: 'weekly',
          usedPercent: 100,
          observedAtMs: 1_000,
          resetLabel: 'later',
          limitWindowSeconds: 604_800,
        }),
      ],
      quotaInventoryObserved: true,
      error: 'HTTP 401 token expired',
      errorStatus: 401,
      ...buildQuotaCredentialIdentity(file),
    } satisfies CodexQuotaState;
    mocks.files = [file];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, quota);
    installCodexQuotaStoreMutationMock();
    const selectionKey = getAuthFileSelectionKey(file);
    const quotaStoreKey = getQuotaCredentialStoreKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [reloadedFile];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    const retainedQuota = (mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[
      quotaStoreKey
    ];
    expect(retainedQuota).toMatchObject({
      status: 'success',
      error: undefined,
      errorStatus: undefined,
      windows: [expect.objectContaining({ id: 'weekly', usedPercent: 100 })],
    });
    const accountCard = findAccountCardByKey(renderer, selectionKey);
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
    expect(readText(accountCard)).not.toContain('accounts.health_available');
    expect(readText(accountCard)).toContain('accounts.health_weekly_exhausted');
  });

  it('keeps an older 429 quota limit after confirmed re-login', async () => {
    const file = {
      ...makeCodexFile('quota-429.codex.json', 'auth-1', 'quota-429@example.com'),
      account_id: 'space-quota-429',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const reloadedFile = {
      ...file,
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    const quota = {
      status: 'error' as const,
      windows: [],
      error: 'HTTP 429 rate limit reached',
      errorStatus: 429,
      failedAtMs: 1_000,
      ...buildQuotaCredentialIdentity(file),
    } satisfies CodexQuotaState;
    mocks.files = [file];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, quota);
    installCodexQuotaStoreMutationMock();
    const selectionKey = getAuthFileSelectionKey(file);
    const quotaStoreKey = getQuotaCredentialStoreKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [reloadedFile];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    const retainedQuota = (mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[
      quotaStoreKey
    ];
    expect(retainedQuota).toMatchObject({
      status: 'error',
      errorStatus: 429,
      failedAtMs: 1_000,
    });
    const accountCard = findAccountCardByKey(renderer, selectionKey);
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
    expect(readText(accountCard)).toContain('accounts.health_limited');
  });

  it('supersedes stale Header authentication while retaining its quota evidence', async () => {
    const file = {
      ...makeCodexFile('header.codex.json', 'auth-1', 'header@example.com'),
      account_id: 'space-header',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const reloadedFile = {
      ...file,
      last_refresh: 2_000,
      modified: 2_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 3_000,
      from_ms: 0,
      to_ms: 3_000,
      items: [
        {
          event_hash: 'stale-auth-header',
          timestamp_ms: 3_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: file.name,
          auth_index: 'auth-1',
          account_snapshot: 'header@example.com',
          auth_provider_snapshot: 'codex',
          header_error_kind: 'auth',
          header_error_code: 'invalid_token',
          header_quota_used_percent: 20,
        },
      ],
    });
    const selectionKey = getAuthFileSelectionKey(file);
    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_reauth');
    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [reloadedFile];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(getAccountCardText(renderer, selectionKey)).not.toContain('accounts.health_reauth');

    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    const quotaDetailView = renderer.root.findByType(AccountQuotaTab).props.detailView;
    expect(quotaDetailView.quota.windows).toEqual(
      expect.arrayContaining([expect.objectContaining({ usedPercent: 20 })])
    );
  });

  it('applies the recovery boundary to a confirmed credential after identity rotation', async () => {
    const original = {
      ...makeCodexFile('codex-old.json', 'auth-1', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...makeCodexFile('codex-new.json', 'auth-2', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    mocks.files = [original];
    const originalSelectionKey = getAuthFileSelectionKey(original);
    const replacementSelectionKey = getAuthFileSelectionKey(replacement);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        originalSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacement];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(
      renderer.root.findAllByProps({ 'data-account-card': originalSelectionKey })
    ).toHaveLength(0);
    expect(getAccountCardText(renderer, replacementSelectionKey)).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('migrates exhausted quota when confirmed re-login rotates only the auth index', async () => {
    const original = {
      ...makeCodexFile('codex.json', 'auth-1', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...original,
      authIndex: 'auth-2',
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    const quota = {
      status: 'success' as const,
      windows: [
        makeCodexQuotaWindow({
          id: 'weekly',
          usedPercent: 100,
          observedAtMs: 1_000,
          limitWindowSeconds: 604_800,
        }),
      ],
      quotaInventoryObserved: true,
      fetchedAtMs: 1_000,
      ...buildQuotaCredentialIdentity(original),
    } satisfies CodexQuotaState;
    const originalStoreKey = getQuotaCredentialStoreKey(original);
    const replacementStoreKey = getQuotaCredentialStoreKey(replacement);
    const replacementAuthFailure = {
      status: 'error' as const,
      windows: [],
      error: 'HTTP 401 token expired',
      errorStatus: 401,
      failedAtMs: 1_500,
      ...buildQuotaCredentialIdentity(replacement),
    } satisfies CodexQuotaState;
    mocks.files = [original];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(original, quota),
      [replacementStoreKey]: replacementAuthFailure,
    };
    installCodexQuotaStoreMutationMock();
    const originalSelectionKey = getAuthFileSelectionKey(original);
    const replacementSelectionKey = getAuthFileSelectionKey(replacement);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        originalSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacement];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(mocks.quotaState.codexQuota).not.toHaveProperty(originalStoreKey);
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [replacementStoreKey]: {
        authFileKey: replacementStoreKey,
        status: 'success',
        windows: [expect.objectContaining({ id: 'weekly', usedPercent: 100 })],
      },
    });
    const accountCard = findAccountCardByKey(renderer, replacementSelectionKey);
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
    expect(readText(accountCard)).not.toContain('accounts.health_available');
    expect(readText(accountCard)).toContain('accounts.health_weekly_exhausted');
  });

  it('migrates a filename and auth-index rotation without dropping an older 429', async () => {
    const original = {
      ...makeCodexFile('codex-old.json', 'auth-1', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...makeCodexFile('codex-new.json', 'auth-2', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    const quota = {
      status: 'error' as const,
      windows: [],
      error: 'HTTP 429 rate limit reached',
      errorStatus: 429,
      failedAtMs: 1_000,
      ...buildQuotaCredentialIdentity(original),
    } satisfies CodexQuotaState;
    mocks.files = [original];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(original, quota);
    installCodexQuotaStoreMutationMock();
    const originalStoreKey = getQuotaCredentialStoreKey(original);
    const replacementStoreKey = getQuotaCredentialStoreKey(replacement);
    const originalSelectionKey = getAuthFileSelectionKey(original);
    const replacementSelectionKey = getAuthFileSelectionKey(replacement);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        originalSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacement];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(mocks.quotaState.codexQuota).not.toHaveProperty(originalStoreKey);
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [replacementStoreKey]: {
        authFileKey: replacementStoreKey,
        status: 'error',
        errorStatus: 429,
        failedAtMs: 1_000,
      },
    });
    const accountCard = findAccountCardByKey(renderer, replacementSelectionKey);
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
    expect(readText(accountCard)).toContain('accounts.health_limited');
  });

  it('clears an unknown-time old 401 while retaining its quota windows during identity rotation', async () => {
    const original = {
      ...makeCodexFile('unknown-time-old.json', 'auth-1', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...makeCodexFile('unknown-time-new.json', 'auth-2', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    const quota = {
      status: 'error' as const,
      windows: [
        makeCodexQuotaWindow({
          id: 'weekly',
          usedPercent: 100,
          observedAtMs: 1_000,
          limitWindowSeconds: 604_800,
        }),
      ],
      quotaInventoryObserved: true,
      error: 'HTTP 401 token expired',
      errorStatus: 401,
      ...buildQuotaCredentialIdentity(original),
    } satisfies CodexQuotaState;
    mocks.files = [original];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(original, quota);
    installCodexQuotaStoreMutationMock();
    const replacementStoreKey = getQuotaCredentialStoreKey(replacement);
    const originalSelectionKey = getAuthFileSelectionKey(original);
    const replacementSelectionKey = getAuthFileSelectionKey(replacement);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        originalSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacement];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(mocks.quotaState.codexQuota).toMatchObject({
      [replacementStoreKey]: {
        authFileKey: replacementStoreKey,
        status: 'success',
        error: undefined,
        errorStatus: undefined,
        windows: [expect.objectContaining({ id: 'weekly', usedPercent: 100 })],
      },
    });
    expect(getAccountCardText(renderer, replacementSelectionKey)).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('migrates only the reauthenticated quota in a shared physical file', async () => {
    const first = {
      ...makeCodexFile('shared.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacementFirst = {
      ...makeCodexFile('shared.json', 'auth-3', 'first@example.com'),
      account_id: 'space-first',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const firstQuota = {
      status: 'success' as const,
      windows: [makeCodexQuotaWindow({ id: 'weekly', usedPercent: 100, observedAtMs: 1_000 })],
      quotaInventoryObserved: true,
      fetchedAtMs: 1_000,
      ...buildQuotaCredentialIdentity(first),
    } satisfies CodexQuotaState;
    const secondQuota = {
      status: 'success' as const,
      windows: [makeCodexQuotaWindow({ id: 'weekly', usedPercent: 30, observedAtMs: 1_000 })],
      quotaInventoryObserved: true,
      fetchedAtMs: 1_000,
      ...buildQuotaCredentialIdentity(second),
    } satisfies CodexQuotaState;
    const replacementStoreKey = getQuotaCredentialStoreKey(replacementFirst);
    const replacementAuthFailure = {
      status: 'error' as const,
      windows: [],
      error: 'HTTP 401 token expired',
      errorStatus: 401,
      failedAtMs: 1_500,
      ...buildQuotaCredentialIdentity(replacementFirst),
    } satisfies CodexQuotaState;
    mocks.files = [first, second];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(first, firstQuota),
      ...buildCredentialScopedQuotaRecord(second, secondQuota),
      [replacementStoreKey]: replacementAuthFailure,
    };
    installCodexQuotaStoreMutationMock();
    const firstStoreKey = getQuotaCredentialStoreKey(first);
    const secondStoreKey = getQuotaCredentialStoreKey(second);
    const firstSelectionKey = getAuthFileSelectionKey(first);
    const replacementSelectionKey = getAuthFileSelectionKey(replacementFirst);
    const secondSelectionKey = getAuthFileSelectionKey(second);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        firstSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacementFirst, second];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(mocks.quotaState.codexQuota).not.toHaveProperty(firstStoreKey);
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [replacementStoreKey]: expect.objectContaining({
        authFileKey: replacementStoreKey,
        windows: [expect.objectContaining({ usedPercent: 100 })],
      }),
      [secondStoreKey]: secondQuota,
    });
    expect(getAccountCardText(renderer, replacementSelectionKey)).not.toContain(
      'accounts.health_reauth'
    );
    expect(getAccountCardText(renderer, secondSelectionKey)).toContain('accounts.health_reauth');
  });

  it('keeps stale raw authentication evidence isolated from a shared-file sibling', async () => {
    const first = {
      ...makeCodexFile('shared.codex.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared.codex.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const refreshedFirst = {
      ...first,
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    mocks.files = [first, second];
    const firstSelectionKey = getAuthFileSelectionKey(first);
    const secondSelectionKey = getAuthFileSelectionKey(second);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        firstSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [refreshedFirst, second];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();

    expect(getAccountCardText(renderer, firstSelectionKey)).not.toContain('accounts.health_reauth');
    expect(getAccountCardText(renderer, secondSelectionKey)).toContain('accounts.health_reauth');
  });

  it('does not leak a shared-file recovery boundary when the reauthenticated sibling is removed', async () => {
    const first = {
      ...makeCodexFile('shared.codex.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared.codex.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const refreshedFirst = {
      ...first,
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    mocks.files = [first, second];
    const firstSelectionKey = getAuthFileSelectionKey(first);
    const secondSelectionKey = getAuthFileSelectionKey(second);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        firstSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [refreshedFirst, second];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();
    expect(getAccountCardText(renderer, firstSelectionKey)).not.toContain('accounts.health_reauth');
    expect(getAccountCardText(renderer, secondSelectionKey)).toContain('accounts.health_reauth');

    mocks.files = [second];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(getAccountCardText(renderer, secondSelectionKey)).toContain('accounts.health_reauth');
  });

  it('clears unique-file recovery before a shared filename can become unique again', async () => {
    const first = {
      ...makeCodexFile('shared.codex.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const refreshedFirst = {
      ...first,
      last_refresh: 3_000,
      modified: 3_100,
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared.codex.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    mocks.files = [first];
    const firstSelectionKey = getAuthFileSelectionKey(first);
    const secondSelectionKey = getAuthFileSelectionKey(second);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        firstSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [refreshedFirst];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();
    expect(getAccountCardText(renderer, firstSelectionKey)).not.toContain('accounts.health_reauth');

    mocks.files = [refreshedFirst, second];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    expect(getAccountCardText(renderer, secondSelectionKey)).toContain('accounts.health_reauth');

    mocks.files = [second];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(getAccountCardText(renderer, secondSelectionKey)).toContain('accounts.health_reauth');
  });

  it('retires old request-history 401 evidence and recognizes a newer 401 after re-login', async () => {
    const file = {
      ...makeCodexFile('history.codex.json', 'auth-1', 'history@example.com'),
      account_id: 'space-history',
    } as AuthFileItem;
    const refreshedFile = {
      ...file,
      last_refresh: Date.now() + 1,
      modified: Date.now() + 2,
    } as AuthFileItem;
    const selectionKey = getAuthFileSelectionKey(file);
    const makeHistoryItem = (timestampMs: number) => ({
      row_key: selectionKey,
      account_key: 'history@example.com',
      matched: true,
      total_requests: 1,
      success_calls: 0,
      failure_calls: 1,
      total_tokens: 0,
      total_cost: 0,
      success_rate: 0,
      first_seen_ms: timestampMs,
      last_seen_ms: timestampMs,
      latest_request: {
        timestamp_ms: timestampMs,
        failed: true,
        fail_status_code: 401,
      },
      recent_requests: [
        {
          timestamp_ms: timestampMs,
          failed: true,
          fail_status_code: 401,
        },
      ],
      sync_status: 'ready',
    });
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([makeHistoryItem(1_000)]));
    const renderer = await renderAccountsPage();
    await flushPromises();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [refreshedFile];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();
    expect(getAccountCardText(renderer, selectionKey)).not.toContain('accounts.health_reauth');

    const newerRequestAtMs = Date.now() + 1_000;
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([makeHistoryItem(newerRequestAtMs)])
    );
    await act(async () => {
      findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();

    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_reauth');
  });

  it('does not confirm a direct re-login when OAuth returns another account', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const wrongAccount = {
      ...makeCodexFile(file.name, 'auth-2', 'other@example.com'),
      status: 'ready',
      statusMessage: '',
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [wrongAccount];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toMatchObject({
      name: 'CodexReauthReconciliationError',
      code: 'identity_unconfirmed',
      message: 'codex_reauth.identity_unconfirmed',
    });

    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toHaveLength(1);
  });

  it('retries a pending direct re-login after Accounts remounts', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      account_id: 'space-codex',
      status: 'error',
      statusMessage: 'token_expired',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    const firstRenderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        firstRenderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockRejectedValueOnce(new Error('temporary auth-file list failure'));
    expect(await runCodexReauthSuccessAndCaptureError()).toEqual(
      new Error('temporary auth-file list failure')
    );
    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toHaveLength(1);

    await act(async () => firstRenderer.unmount());
    mountedAccountsRenderers.delete(firstRenderer);
    mocks.files = [
      { ...file, status: 'ready', statusMessage: '', last_refresh: 3_000, modified: 3_100 },
    ] as AuthFileItem[];

    const secondRenderer = await renderAccountsPage();
    await flushPromises();

    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toEqual([]);
    expect(getAccountCardText(secondRenderer, selectionKey)).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('keeps pending direct re-login retries isolated by CPA connection', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockRejectedValueOnce(new Error('temporary auth-file list failure'));
    expect(await runCodexReauthSuccessAndCaptureError()).toEqual(
      new Error('temporary auth-file list failure')
    );

    mocks.apiBase = 'http://cpa-b.local:8317';
    mocks.managementKey = 'key-b';
    mocks.loadFiles.mockImplementation(async () => [
      { ...file, status: 'ready', statusMessage: '', last_refresh: 3_000, modified: 3_100 },
    ]);
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toHaveLength(1);
    expect(listPendingAccountDirectReauths('http://cpa-b.local:8317:key-b')).toEqual([]);
  });

  it('reloads credentials when the CPA connection fingerprint changes', async () => {
    const renderer = await renderAccountsPage();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(1);

    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);

    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
  });

  it('reloads account history when only the CPA connection fingerprint changes', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);

    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);

    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);
  });

  it('clears quota snapshot state and ignores a late query from the previous connection', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    const rowKey = 'codex.json\u0000auth-1';
    const fetchedAtMs = Date.now();
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(rowKey)}&tab=quota`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs,
      quotaInventoryObserved: true,
      windows: [
        {
          id: 'five-hour',
          label: 'Five hours',
          usedPercent: 20,
          resetAtMs: fetchedAtMs + 60 * 60 * 1000,
          resetLabel: new Date(fetchedAtMs + 60 * 60 * 1000).toISOString(),
          resetAccuracy: 'exact',
          limitWindowSeconds: 5 * 60 * 60,
        },
      ],
    });
    const lateQuery = createDeferred<Awaited<ReturnType<typeof accountQuotaSnapshotApi.query>>>();
    vi.mocked(accountQuotaSnapshotApi.query)
      .mockImplementationOnce(() => lateQuery.promise)
      .mockResolvedValue({ generated_at_ms: fetchedAtMs, items: [] });

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalledTimes(1);
    const previousQuerySignal = vi.mocked(accountQuotaSnapshotApi.query).mock.calls[0]?.[4] as
      | AbortSignal
      | undefined;
    expect(previousQuerySignal?.aborted).toBe(false);

    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    expect(previousQuerySignal?.aborted).toBe(true);

    lateQuery.resolve({
      generated_at_ms: fetchedAtMs + 1,
      items: [
        {
          row_key: rowKey,
          account_key: rowKey,
          provider: 'codex',
          windows: [
            {
              provider_window_id: 'five-hour',
              window_kind: 'five_hour',
              window_mode: 'fixed',
              model_scope_kind: 'all',
              source: 'response_header',
              observed_at_ms: fetchedAtMs + 1,
              boundary_accuracy: 'derived',
              cycle_start_ms: fetchedAtMs - 1_000,
              cycle_end_ms: fetchedAtMs + 60 * 60 * 1000,
              duration_seconds: 5 * 60 * 60,
              used_percent: 95,
              remaining_percent: 5,
              stale: false,
            },
          ],
        },
      ],
    });
    await flushPromises();

    const quotaCard = renderer.root
      .findAllByType(QuotaWindowCard)
      .find((node) => node.props.window.providerWindowId === 'five-hour');
    expect(quotaCard?.props.window.usedPercent).toBe(20);
  });

  it('restarts the initial credential load when StrictMode replays effects', async () => {
    let renderer: ReactTestRenderer | null = null;
    await act(async () => {
      renderer = create(
        <StrictMode>
          <AccountsPage />
        </StrictMode>
      );
      await Promise.resolve();
    });
    mountedAccountsRenderers.add(renderer!);

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
  });

  it('initializes the active view from the accounts view query', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=oauth' };

    const renderer = await renderAccountsPage();

    expect(treeText(renderer)).toContain('oauth-excluded-add');
    expect(findHostButtonByText(renderer, 'accounts.tab_oauth').props['aria-selected']).toBe(true);
  });

  it('starts the OAuth rule preview empty instead of assuming a model', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=oauth' };

    const renderer = await renderAccountsPage();
    const previewInput = renderer.root
      .findAllByType(Input)
      .find((node) => node.props['aria-label'] === 'accounts.oauth_preview_input_label');

    expect(previewInput?.props.value).toBe('');
    expect(treeText(renderer)).toContain('accounts.oauth_preview_empty');
  });

  it('prioritizes affected OAuth previews, collapses direct providers and supports filtering', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=oauth' };
    mocks.files = [
      makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      {
        name: 'claude.json',
        type: 'claude',
        provider: 'claude',
        account: 'claude@example.com',
        disabled: false,
      } as AuthFileItem,
      {
        name: 'kimi.json',
        type: 'kimi',
        provider: 'kimi',
        account: 'kimi@example.com',
        disabled: false,
      } as AuthFileItem,
    ];
    mocks.oauthExcluded = { kimi: ['team-*'] };
    mocks.oauthModelAlias = {
      codex: [{ name: 'gpt-5-codex', alias: 'team-codex' }],
    };

    const renderer = await renderAccountsPage();
    const previewInput = renderer.root
      .findAllByType(Input)
      .find((node) => node.props['aria-label'] === 'accounts.oauth_preview_input_label');
    if (!previewInput) throw new Error('OAuth preview input not found');

    act(() => previewInput.props.onChange({ target: { value: 'team-codex' } }));

    const getRenderedProviders = () =>
      renderer.root
        .findAll((node) => typeof node.props['data-oauth-preview-provider'] === 'string')
        .map((node) => node.props['data-oauth-preview-provider']);

    expect(getRenderedProviders()).toEqual(['codex', 'kimi']);
    const directSummary = renderer.root.findByProps({
      'data-oauth-preview-direct-summary': 1,
    });
    expect(directSummary.props['aria-expanded']).toBe(false);

    act(() => directSummary.props.onClick());
    expect(getRenderedProviders()).toEqual(['codex', 'kimi', 'claude']);

    const providerSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.id === 'oauth-preview-provider');
    if (!providerSelect) throw new Error('OAuth preview provider filter not found');
    act(() => providerSelect.props.onChange('claude'));

    expect(getRenderedProviders()).toEqual(['claude']);
    expect(
      renderer.root.findAll(
        (node) => typeof node.props['data-oauth-preview-direct-summary'] === 'number'
      )
    ).toHaveLength(0);
  });

  it('opens OAuth editors from a deep link', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?view=oauth&editor=excluded&editorProvider=codex',
    };

    const renderer = await renderAccountsPage();

    expect(treeText(renderer)).toContain('oauth-excluded-editor-open');
    expect(mocks.lastExcludedEditorProps?.provider).toBe('codex');
  });

  it('restores filters and account detail tabs from the URL', async () => {
    mocks.files = [
      makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      {
        name: 'xai.json',
        type: 'xai',
        provider: 'xai',
        account: 'xai@example.com',
        disabled: false,
      } as AuthFileItem,
    ];
    mocks.location = {
      pathname: '/accounts',
      search: '?provider=codex&account=codex.json%00auth-1&tab=quota',
    };

    const renderer = await renderAccountsPage();

    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(0);
    expect(findHostButtonByText(renderer, 'accounts.detail_tab_quota').props['aria-selected']).toBe(
      true
    );
    expect(
      renderer.root.findByProps({ id: 'accounts-provider-filter-codex' }).props['aria-selected']
    ).toBe(true);
  });

  it('keeps newer search input when its own URL write is reported back late', async () => {
    mocks.location = { pathname: '/accounts', search: '' };
    const renderer = await renderAccountsPage();
    const typeSearch = async (value: string) => {
      await act(async () => {
        findInputByAriaLabel(renderer, 'accounts.search_label').props.onChange({
          target: { value },
        });
      });
    };
    const reportLocation = async (search: string) => {
      mocks.location = { pathname: '/accounts', search };
      await act(async () => {
        renderer.update(<AccountsPage />);
        await Promise.resolve();
      });
    };
    const searchValue = () => findInputByAriaLabel(renderer, 'accounts.search_label').props.value;

    await typeSearch('co');
    await typeSearch('codex');
    expect(mocks.navigate).toHaveBeenLastCalledWith(
      { pathname: '/accounts', search: '?search=codex' },
      { replace: true }
    );

    // The router reports the first write after the user has already typed more.
    await reportLocation('?search=co');
    expect(searchValue()).toBe('codex');
    await reportLocation('?search=codex');
    expect(searchValue()).toBe('codex');

    // A search the page did not write itself (e.g. a link) still applies.
    await reportLocation('?search=xai');
    expect(searchValue()).toBe('xai');
  });

  it('opens the configuration tab from a deep link', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };

    const renderer = await renderAccountsPage();

    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props['aria-selected']
    ).toBe(true);
    expect(treeText(renderer)).toContain('accounts.config_section_routing');
    expect(mocks.configurationEnabledCalls).toContain(true);
    expect(mocks.lastUnsavedGuardOptions?.enabled).toBe(true);
    expect(typeof mocks.lastUnsavedGuardOptions?.shouldBlock).toBe('function');
    const shouldBlock = mocks.lastUnsavedGuardOptions?.shouldBlock;
    if (typeof shouldBlock !== 'function') throw new Error('missing navigation blocker');
    expect(
      shouldBlock({
        currentLocation: mocks.location,
        nextLocation: { pathname: '/accounts', search: '?view=health&healthMode=local' },
      })
    ).toBe(false);
  });

  it('loads runtime models and global model rules from a models deep link', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=models',
    };

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_models').props['aria-selected']
    ).toBe(true);
    expect(mocks.showModels).toHaveBeenCalledWith(mocks.files[0]);
    expect(mocks.loadExcluded).toHaveBeenCalledTimes(1);
    expect(mocks.loadModelAlias).toHaveBeenCalledTimes(1);
  });

  it('masks the models summary credential name when credential display is masked', async () => {
    mocks.files = [
      makeCodexFile('customer-private.json', 'auth-1', 'customer-private@example.com'),
    ];
    mocks.location = {
      pathname: '/accounts',
      search: '?display=masked&account=customer-private.json%00auth-1&tab=models',
    };

    const renderer = await renderAccountsPage();

    expect(renderer.root.findByType(AccountModelsTab).props.fileName).toBe('cus***vate.json');
  });

  it('migrates legacy credential detail links to configuration without rendering the old tab', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=credential',
    };

    const renderer = await renderAccountsPage();
    const detailTabLabels = renderer.root
      .findAll((node) => node.type === 'button' && node.props.role === 'tab')
      .map((node) => readText(node.props.children));

    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props['aria-selected']
    ).toBe(true);
    expect(detailTabLabels).not.toContain('accounts.detail_tab_credential');
    expect(mocks.configurationEnabledCalls).toContain(true);
  });

  it('passes the number of runtime identities sharing the selected physical source', async () => {
    mocks.files = [
      makeCodexFile('codex.json', 'auth-1', 'first@example.com'),
      makeCodexFile('codex.json', 'auth-2', 'second@example.com'),
    ];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };

    await renderAccountsPage();

    expect(mocks.configurationSourceMemberCounts).toContain(2);
  });

  it('shows the provider icon in the credential detail title', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
      await Promise.resolve();
    });

    const providerIcon = renderer.root.findByProps({ 'data-account-provider-icon': 'codex' });
    expect(providerIcon.findByType('img').props.alt).toBe('');
    expect(providerIcon.findByType('img').props.src).toContain('codex');
  });

  it('keeps Codex credential refresh in the drawer more menu', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    const refreshItem = findDrawerMoreItem(renderer, 'refresh-credential');

    expect(refreshItem.label).toBe('auth_files.credential_refresh_button');
    expect(refreshItem.disabled).toBe(false);
    await act(async () => {
      refreshItem.onClick();
      await Promise.resolve();
    });
    expect(mocks.handleCredentialRefresh).toHaveBeenCalledWith(mocks.files[0]);
  });

  it('confirms before leaving a dirty configuration tab', async () => {
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
      await Promise.resolve();
    });

    expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props['aria-selected']
    ).toBe(true);

    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => void;
    };
    await act(async () => {
      confirmation.onConfirm();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.configurationReset).toHaveBeenCalledTimes(1);
    expect(findHostButtonByText(renderer, 'accounts.detail_tab_quota').props['aria-selected']).toBe(
      true
    );
  });

  it('preserves a dirty draft when switching between configuration and models', async () => {
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_models').props.onClick();
      await Promise.resolve();
    });

    expect(mocks.showConfirmation).not.toHaveBeenCalled();
    expect(mocks.configurationReset).not.toHaveBeenCalled();
    expect(mocks.allowNextNavigation).toHaveBeenCalledTimes(1);
    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_models').props['aria-selected']
    ).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/accounts',
        search: '?account=codex.json%00auth-1&tab=models',
      },
      { replace: true }
    );
    expect(mocks.configurationEnabledCalls).toContain(true);
  });

  it('refreshes the credential configuration snapshot with the models workspace when clean', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=models',
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      renderer.root.findByType(AccountModelsTab).props.onRefresh();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.refreshModels).toHaveBeenCalledWith(mocks.files[0]);
    expect(mocks.loadExcluded).toHaveBeenCalled();
    expect(mocks.loadModelAlias).toHaveBeenCalled();
    expect(mocks.configurationReload).toHaveBeenCalledTimes(1);
  });

  it('uses the same dirty guard for drawer close and browser navigation', async () => {
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();
    const drawer = renderer.root.findByType(Drawer);

    const closeRequest = drawer.props.onBeforeClose?.();
    expect(closeRequest).toBeInstanceOf(Promise);
    expect(mocks.lastUnsavedGuardOptions?.enabled).toBe(true);
    const shouldBlock = mocks.lastUnsavedGuardOptions?.shouldBlock;
    if (typeof shouldBlock !== 'function') throw new Error('missing navigation blocker');
    expect(
      shouldBlock({
        currentLocation: mocks.location,
        nextLocation: {
          pathname: '/accounts',
          search: '?account=codex.json%00auth-1&tab=models',
        },
      })
    ).toBe(false);
    expect(
      shouldBlock({
        currentLocation: mocks.location,
        nextLocation: {
          pathname: '/accounts',
          search: '?account=codex.json%00auth-1&tab=quota',
        },
      })
    ).toBe(true);

    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onCancel: () => void;
    };
    confirmation.onCancel();
    await expect(closeRequest).resolves.toBe(false);
    expect(mocks.configurationReset).not.toHaveBeenCalled();
  });

  it('guards deletion of the open credential without discarding the draft before deletion', async () => {
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();
    const deleteItem = findDrawerMoreItem(renderer, 'delete');

    await act(async () => {
      deleteItem.onClick();
      await Promise.resolve();
    });

    expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
    expect(mocks.handleDelete).not.toHaveBeenCalled();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => void;
    };

    await act(async () => {
      confirmation.onConfirm();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.handleDelete).toHaveBeenCalledWith(mocks.files[0]);
    expect(mocks.configurationReset).not.toHaveBeenCalled();
  });

  it('does not let router navigation discard a configuration while it is saving', async () => {
    mocks.configurationDirty = true;
    mocks.configurationSaving = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    await renderAccountsPage();

    const confirmNavigation = mocks.lastUnsavedGuardOptions?.onConfirmNavigation;
    if (!confirmNavigation) throw new Error('missing router confirmation hook');
    expect(await confirmNavigation()).toBe(false);
    expect(mocks.configurationReset).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith('accounts.config_save_in_progress', 'info');
  });

  it('disables drawer credential mutations while configuration is saving', async () => {
    mocks.configurationSaving = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();

    expect(findButtonByText(renderer, 'accounts.disable').props.disabled).toBe(true);
    expect(findDrawerMoreItem(renderer, 'refresh-credential').disabled).toBe(true);
    expect(findDrawerMoreItem(renderer, 'delete').disabled).toBe(true);
    expect(findDrawerMoreItem(renderer, 'download').disabled).toBe(false);
    expect(findButtonByText(renderer, 'accounts.refresh_quota').props.disabled).not.toBe(true);
  });

  it('clears the selected account and detail tab from the URL after the drawer closes', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?provider=codex&account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();
    const drawer = renderer.root.findByType(Drawer);

    act(() => {
      drawer.props.onClose();
    });

    expect(mocks.allowNextNavigation).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith(
      { pathname: '/accounts', search: '?provider=codex' },
      { replace: true }
    );
  });

  it('confirms before switching workspace views and then allows the intended navigation', async () => {
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
      await Promise.resolve();
    });
    expect(mocks.navigate).not.toHaveBeenCalledWith(
      expect.objectContaining({ search: expect.stringContaining('view=health') }),
      expect.anything()
    );

    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => void;
    };
    await act(async () => {
      confirmation.onConfirm();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.allowNextNavigation).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/accounts',
        search: '?view=health&healthMode=local&account=codex.json%00auth-1&tab=config',
      },
      { replace: false }
    );
  });

  it('filters credential rows through platform tabs without rendering a duplicate selector', async () => {
    mocks.files = [
      makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      {
        name: 'xai.json',
        type: 'xai',
        provider: 'xai',
        account: 'xai@example.com',
        disabled: false,
      } as AuthFileItem,
    ];

    const renderer = await renderAccountsPage();
    const platformControls = renderer.root.findAll(
      (node) => node.props['aria-label'] === 'accounts.provider_filter'
    );

    expect(platformControls).toHaveLength(1);
    expect(platformControls[0]?.props.role).toBe('tablist');

    await act(async () => {
      renderer.root
        .findByProps({ id: 'accounts-provider-filter-xai' })
        .props.onClick({ preventDefault: () => {} });
      await Promise.resolve();
    });

    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(1);
    expect(mocks.navigate).toHaveBeenCalledWith(
      { pathname: '/accounts', search: '?provider=xai' },
      { replace: true }
    );
  });

  it('removes an account deep link after files load without a matching account', async () => {
    mocks.location = {
      pathname: '/accounts',
      search: '?account=missing.json%00auth-9&tab=diagnostics',
    };

    await renderAccountsPage();
    await flushPromises();

    expect(mocks.navigate).toHaveBeenCalledWith(
      { pathname: '/accounts', search: '' },
      { replace: true }
    );
  });

  it('resets omitted filters to defaults during later browser navigation', async () => {
    mocks.location = { pathname: '/accounts', search: '?provider=codex' };
    mocks.files = [
      makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      {
        name: 'xai.json',
        type: 'xai',
        provider: 'xai',
        account: 'xai@example.com',
        disabled: false,
      } as AuthFileItem,
    ];
    const renderer = await renderAccountsPage();

    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(0);

    mocks.location = { pathname: '/accounts', search: '?provider=xai' };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(1);

    mocks.location = { pathname: '/accounts', search: '' };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(1);
  });

  it('synchronizes layout mode from location search after mount and updates UI layout', async () => {
    mocks.location = { pathname: '/accounts', search: '?layout=table' };
    const renderer = await renderAccountsPage();

    expect(
      renderer.root.findAllByProps({ 'data-account-list-header': 'true' })
    ).toHaveLength(1);
    const tableButton = renderer.root.findByProps({
      'aria-label': 'accounts.view_mode_table',
    });
    expect(tableButton.props['aria-pressed']).toBe(true);
    const gridButton = renderer.root.findByProps({
      'aria-label': 'accounts.view_mode_grid',
    });
    expect(gridButton.props['aria-pressed']).toBe(false);

    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    expect(
      renderer.root.findAllByProps({ 'data-account-list-header': 'true' })
    ).toHaveLength(0);
    expect(
      renderer.root.findByProps({ 'aria-label': 'accounts.view_mode_grid' }).props['aria-pressed']
    ).toBe(true);
    expect(
      renderer.root.findByProps({ 'aria-label': 'accounts.view_mode_table' }).props['aria-pressed']
    ).toBe(false);

    mocks.location = { pathname: '/accounts', search: '?layout=table' };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    expect(
      renderer.root.findAllByProps({ 'data-account-list-header': 'true' })
    ).toHaveLength(1);
    expect(
      renderer.root.findByProps({ 'aria-label': 'accounts.view_mode_table' }).props['aria-pressed']
    ).toBe(true);
    expect(
      renderer.root.findByProps({ 'aria-label': 'accounts.view_mode_grid' }).props['aria-pressed']
    ).toBe(false);
  });

  it('resets omitted filters when the hash changes outside React Router navigation', async () => {
    const windowEvents = new EventTarget();
    const location = { hash: '#/accounts?provider=codex' };
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      location,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
        clear: () => storage.clear(),
      },
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    });
    mocks.location = { pathname: '/accounts', search: '?provider=codex' };
    mocks.files = [
      makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      {
        name: 'xai.json',
        type: 'xai',
        provider: 'xai',
        account: 'xai@example.com',
        disabled: false,
      } as AuthFileItem,
    ];
    const renderer = await renderAccountsPage();

    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(0);

    try {
      await act(async () => {
        location.hash = '#/accounts';
        windowEvents.dispatchEvent(new Event('hashchange'));
        await Promise.resolve();
      });

      expect(
        renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
      ).toHaveLength(1);
      expect(
        renderer.root.findAllByProps({
          'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
        })
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('restores an unsupported external hash navigation until dirty changes are confirmed', async () => {
    const windowEvents = new EventTarget();
    const browserLocation = {
      hash: '#/accounts?account=codex.json%00auth-1&tab=config',
    };
    const browserHistory = {
      state: { idx: 7 } as unknown,
      replaceState: vi.fn((state: unknown, _title: string, url: string) => {
        browserHistory.state = state;
        browserLocation.hash = url;
      }),
    };
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      location: browserLocation,
      history: browserHistory,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
        clear: () => storage.clear(),
      },
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    });
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=config',
    };

    try {
      await renderAccountsPage();
      browserHistory.state = null;
      browserLocation.hash = '#/accounts?view=health&healthMode=local';

      await act(async () => {
        windowEvents.dispatchEvent(new Event('popstate'));
        await Promise.resolve();
      });

      expect(browserHistory.replaceState).toHaveBeenCalledWith(
        { idx: 7 },
        '',
        '#/accounts?account=codex.json%00auth-1&tab=config'
      );
      expect(browserLocation.hash).toBe('#/accounts?account=codex.json%00auth-1&tab=config');
      expect(mocks.navigate).not.toHaveBeenCalledWith(
        '/accounts?view=health&healthMode=local',
        expect.anything()
      );

      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => void;
      };
      await act(async () => {
        confirmation.onConfirm();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mocks.configurationReset).toHaveBeenCalledTimes(1);
      expect(mocks.allowNavigationTo).toHaveBeenCalledWith(
        '/accounts?view=health&healthMode=local'
      );
      expect(mocks.navigate).toHaveBeenCalledWith('/accounts?view=health&healthMode=local', {
        replace: true,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('loads passive Header quota evidence with the initial credential list', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    const observedAtMs = Date.now();
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: observedAtMs,
      from_ms: observedAtMs - 1_000,
      to_ms: observedAtMs,
      items: [
        {
          event_hash: 'initial-header-quota',
          timestamp_ms: observedAtMs,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 80,
          header_quota_recover_at_ms: observedAtMs + 5 * 60 * 60 * 1000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);
    expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).not.toHaveBeenCalled();
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledWith(
      'http://manager.local:18317',
      'manager-key',
      10
    );
    expect(mocks.getCodexInspectionRun).not.toHaveBeenCalled();
    expect(mocks.loadExcluded).not.toHaveBeenCalled();
    expect(mocks.loadModelAlias).not.toHaveBeenCalled();
    expect(mocks.getAnalytics).not.toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).not.toHaveBeenCalled();
    expect(getAccountListItemTexts(renderer)[0]).toContain('accounts.quota_details_only');
    expect(getAccountListItemTexts(renderer)[0]).not.toContain('accounts.quota_source_none');
    expect(getAccountListItemTexts(renderer)[0]).not.toContain('20%');
    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();
  });

  it('filters xAI quota limits using only unexpired provider usage evidence', async () => {
    const generatedAtMs = 3_000;
    const activeFile = {
      name: 'xai-active.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-active',
      account: 'active@example.com',
      disabled: false,
    } as AuthFileItem;
    const expiredFile = {
      name: 'xai-expired.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-expired',
      account: 'expired@example.com',
      disabled: false,
    } as AuthFileItem;
    mocks.files = [activeFile, expiredFile];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: generatedAtMs,
      from_ms: 1_000,
      to_ms: generatedAtMs,
      items: [
        {
          event_hash: 'xai-active-provider-usage',
          timestamp_ms: 2_000,
          auth_file_snapshot: activeFile.name,
          auth_index: 'xai-active',
          account_snapshot: 'active@example.com',
          auth_provider_snapshot: 'xai',
          response_metadata: {
            provider_usage: {
              provider: 'xai',
              state: 'exhausted',
              actual: 100,
              limit: 100,
              remaining: 0,
              recover_at_ms: generatedAtMs + 1_000,
            },
          },
        },
        {
          event_hash: 'xai-expired-provider-usage',
          timestamp_ms: 1_500,
          auth_file_snapshot: expiredFile.name,
          auth_index: 'xai-expired',
          account_snapshot: 'expired@example.com',
          auth_provider_snapshot: 'xai',
          response_metadata: {
            provider_usage: {
              provider: 'xai',
              state: 'exhausted',
              actual: 100,
              limit: 100,
              remaining: 0,
              recover_at_ms: generatedAtMs - 1,
            },
          },
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    const statusSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.status_filter');
    if (!statusSelect) throw new Error('Accounts status filter not found');
    await act(async () => {
      statusSelect.props.onChange('quota_limited');
      await Promise.resolve();
    });

    const visibleRows = getAccountListItemTexts(renderer);
    expect(visibleRows).toHaveLength(1);
    expect(visibleRows[0]).toContain(activeFile.name);
    expect(visibleRows[0]).not.toContain(expiredFile.name);
  });

  it('polls passive Header evidence only while the accounts view is visible', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    const documentEvents = new EventTarget();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    });
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };

    await renderAccountsPage();
    await flushPromises();
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(2);
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);

    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(2);
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);

    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(3);
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(3);
  });

  it('does not restart an in-flight full history load on passive refresh', async () => {
    vi.useFakeTimers();
    mocks.files = Array.from({ length: 401 }, (_, index) =>
      makeCodexFile(
        `credential-${String(index + 1).padStart(3, '0')}.json`,
        `auth-${index + 1}`,
        `account-${index + 1}@example.com`
      )
    );
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const firstBatches = [
      createDeferred<AccountHistoryResponseForTest>(),
      createDeferred<AccountHistoryResponseForTest>(),
    ];
    let requestIndex = 0;
    mocks.getAccountHistory.mockImplementation(() => {
      const currentIndex = requestIndex;
      requestIndex += 1;
      return currentIndex < firstBatches.length
        ? firstBatches[currentIndex].promise
        : Promise.resolve(makeAccountHistoryResponse([]));
    });

    await renderAccountsPage();
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);
    const initialSignals = mocks.getAccountHistory.mock.calls.map((call) => call[3] as AbortSignal);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);
    expect(initialSignals.every((signal) => signal.aborted === false)).toBe(true);

    await act(async () => {
      firstBatches.forEach((batch) => batch.resolve(makeAccountHistoryResponse([])));
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushPromises();
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(6);
  });

  it('keeps successful history batches when another batch fails', async () => {
    mocks.files = Array.from({ length: 201 }, (_, index) =>
      makeCodexFile(
        `credential-${String(index + 1).padStart(3, '0')}.json`,
        `auth-${index + 1}`,
        `account-${index + 1}@example.com`
      )
    );
    const problemFile = mocks.files[200];
    const problemRowKey = getAuthFileSelectionKey(problemFile);
    mocks.location = { pathname: '/accounts', search: '?status=problem' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockImplementation(
      async (_base, _managementKey, request: AccountHistoryRequestForTest) => {
        const targets = request.accounts as Array<{ row_key?: string }>;
        if (!targets.some((target) => target.row_key === problemRowKey)) {
          throw new Error('first batch unavailable');
        }
        return makeAccountHistoryResponse([
          {
            row_key: problemRowKey,
            account_key: 'problem-account',
            matched: true,
            total_requests: 1,
            success_calls: 0,
            failure_calls: 1,
            total_tokens: 0,
            total_cost: 0,
            success_rate: 0,
            first_seen_ms: 2_000,
            last_seen_ms: 2_000,
            latest_request: {
              timestamp_ms: 2_000,
              failed: true,
              fail_status_code: 401,
            },
            recent_requests: [
              {
                timestamp_ms: 2_000,
                failed: true,
                fail_status_code: 401,
              },
            ],
            sync_status: 'ready',
          },
        ]);
      }
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': problemRowKey,
      })
    ).toHaveLength(1);
    expect(getAccountListItemTexts(renderer).join('\n')).toContain('accounts.health_reauth');
  });

  it('retains mixed quota Header evidence without leaving stale reauth filters', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 2_000,
      from_ms: 0,
      to_ms: 2_000,
      items: [
        {
          event_hash: 'mixed-auth-quota-header',
          timestamp_ms: 1_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_error_kind: 'auth',
          header_error_code: 'invalid_api_key',
          header_trace_id: 'trace-mixed-auth-quota',
          header_quota_used_percent: 100,
          response_metadata: {
            quota: {
              rate_limit_reached_type: 'secondary',
              recover_at_ms: 9_000,
            },
            errors: {
              kind: 'auth',
              code: 'invalid_token',
            },
          },
        },
      ],
    });
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'codex.json\u0000auth-1',
          account_key: 'codex@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 1,
          failure_calls: 0,
          total_tokens: 10,
          total_cost: 0.01,
          success_rate: 1,
          first_seen_ms: 2_000,
          last_seen_ms: 2_000,
          latest_request: { timestamp_ms: 2_000, failed: false },
          recent_requests: [{ timestamp_ms: 2_000, failed: false }],
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(getAccountListItemTexts(renderer).join('\n')).toContain('accounts.health_limited');

    const searchInput = findInputByAriaLabel(renderer, 'accounts.search_label');
    await act(async () => {
      searchInput.props.onChange({ target: { value: 'invalid_api_key' } });
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);

    await act(async () => {
      searchInput.props.onChange({ target: { value: 'trace-mixed-auth-quota' } });
    });
    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(1);

    await act(async () => {
      searchInput.props.onChange({ target: { value: '' } });
    });

    const operationalSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
    if (!operationalSelect) throw new Error('Accounts operational filter not found');
    await act(async () => {
      operationalSelect.props.onChange('reauth');
      await Promise.resolve();
    });

    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('clears an older quota-refresh 401 after a newer successful request', async () => {
    const file = mocks.files[0];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      windows: [],
      fetchedAtMs: 1_000,
      failedAtMs: 1_000,
      error: 'HTTP 401 unauthorized',
      errorStatus: 401,
    });
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'codex.json\u0000auth-1',
          account_key: 'codex@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 1,
          failure_calls: 0,
          total_tokens: 10,
          total_cost: 0.01,
          success_rate: 1,
          first_seen_ms: 2_000,
          last_seen_ms: 2_000,
          latest_request: { timestamp_ms: 2_000, failed: false },
          recent_requests: [{ timestamp_ms: 2_000, failed: false }],
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_available');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
    expect(readText(accountCard)).not.toContain('HTTP 401 unauthorized');

    const operationalSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
    if (!operationalSelect) throw new Error('Accounts operational filter not found');
    await act(async () => {
      operationalSelect.props.onChange('reauth');
      await Promise.resolve();
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('does not classify a disabled account with current authentication failure as recovered', async () => {
    const authenticationFailure = {
      ...makeCodexFile('auth-failure.json', 'auth-failure', 'auth-failure@example.com'),
      disabled: true,
      status_code: 401,
      status_message: 'unauthorized',
      updated_at_ms: 2_000,
    } as AuthFileItem;
    const recovered = {
      ...makeCodexFile('recovered.json', 'recovered', 'recovered@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [authenticationFailure, recovered];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: getAuthFileSelectionKey(recovered),
          account_key: 'recovered@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 1,
          failure_calls: 0,
          total_tokens: 10,
          total_cost: 0.01,
          success_rate: 1,
          first_seen_ms: 3_000,
          last_seen_ms: 3_000,
          latest_request: { timestamp_ms: 3_000, failed: false },
          recent_requests: [{ timestamp_ms: 3_000, failed: false }],
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();
    const operationalSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
    if (!operationalSelect) throw new Error('Accounts operational filter not found');

    await act(async () => {
      operationalSelect.props.onChange('recovered');
      await Promise.resolve();
    });

    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(authenticationFailure),
      })
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(recovered),
      })
    ).toHaveLength(1);
  });

  it('keeps a superseded raw 401 out of both reauth filters', async () => {
    const credentialUpdatedAtMs = 1_700_000_000_000;
    const successfulRequestAtMs = credentialUpdatedAtMs + 1_000;
    mocks.files = [
      {
        ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
        status_code: 401,
        status_message: 'unauthorized',
        updated_at_ms: credentialUpdatedAtMs,
      } as AuthFileItem,
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'codex.json\u0000auth-1',
          account_key: 'codex@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 1,
          failure_calls: 0,
          total_tokens: 10,
          total_cost: 0.01,
          success_rate: 1,
          first_seen_ms: successfulRequestAtMs,
          last_seen_ms: successfulRequestAtMs,
          latest_request: { timestamp_ms: successfulRequestAtMs, failed: false },
          recent_requests: [{ timestamp_ms: successfulRequestAtMs, failed: false }],
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_available');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
      await Promise.resolve();
    });
    await flushPromises();
    expect(
      renderer.root.findAllByProps({ 'data-overview-recent-status-message': 'true' })
    ).toHaveLength(0);

    const statusSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.status_filter');
    const operationalSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
    if (!statusSelect || !operationalSelect) throw new Error('Accounts reauth filters not found');

    await act(async () => {
      statusSelect.props.onChange('reauth');
      await Promise.resolve();
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);

    await act(async () => {
      statusSelect.props.onChange('all');
      operationalSelect.props.onChange('reauth');
      await Promise.resolve();
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('keeps quota Header evidence when a newer request clears a same-batch quota-refresh 401', async () => {
    const file = mocks.files[0];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      windows: [],
      fetchedAtMs: 1_000,
      failedAtMs: 1_000,
      error: 'HTTP 401 unauthorized',
      errorStatus: 401,
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 2_000,
      from_ms: 0,
      to_ms: 2_000,
      items: [
        {
          event_hash: 'quota-refresh-401-header',
          timestamp_ms: 1_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_error_kind: 'auth',
          header_error_code: 'invalid_api_key',
          header_quota_used_percent: 100,
          header_quota_recover_at_ms: 9_000,
        },
      ],
    });
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'codex.json\u0000auth-1',
          account_key: 'codex@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 1,
          failure_calls: 0,
          total_tokens: 10,
          total_cost: 0.01,
          success_rate: 1,
          first_seen_ms: 2_000,
          last_seen_ms: 2_000,
          latest_request: { timestamp_ms: 2_000, failed: false },
          recent_requests: [{ timestamp_ms: 2_000, failed: false }],
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_limited');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');

    const searchInput = findInputByAriaLabel(renderer, 'accounts.search_label');
    await act(async () => {
      searchInput.props.onChange({ target: { value: 'invalid_api_key' } });
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('lets newer healthy Header quota replace an older quota-refresh 401', async () => {
    const file = mocks.files[0];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      windows: [],
      fetchedAtMs: 1_000,
      failedAtMs: 1_000,
      error: 'HTTP 401 unauthorized',
      errorStatus: 401,
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 2_000,
      from_ms: 0,
      to_ms: 2_000,
      items: [
        {
          event_hash: 'newer-healthy-quota-header',
          timestamp_ms: 2_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 20,
          header_quota_plan_type: 'plus',
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_available');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');

    const operationalSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
    if (!operationalSelect) throw new Error('Accounts operational filter not found');
    await act(async () => {
      operationalSelect.props.onChange('reauth');
      await Promise.resolve();
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('does not let an older Header diagnostic override a newer complete quota refresh', async () => {
    const file = mocks.files[0];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      quotaInventoryObserved: true,
      fetchedAtMs: 2_000,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 20,
          resetLabel: 'Mon',
          modelScope: CODEX_MAIN_SCOPE,
        },
      ],
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 2_000,
      from_ms: 0,
      to_ms: 2_000,
      items: [
        {
          event_hash: 'older-stale-diagnostic',
          timestamp_ms: 1_000,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_error_kind: 'auth',
          header_error_code: 'invalid_api_key',
          header_trace_id: 'trace-older-diagnostic',
          header_quota_used_percent: 100,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_available');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
    expect(readText(accountCard)).not.toContain('accounts.health_limited');

    const searchInput = findInputByAriaLabel(renderer, 'accounts.search_label');
    for (const value of ['invalid_api_key', 'trace-older-diagnostic']) {
      await act(async () => {
        searchInput.props.onChange({ target: { value } });
      });
      expect(
        renderer.root.findAll(
          (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
        )
      ).toHaveLength(0);
    }
  });

  it('keeps same-time Header quota but removes auth diagnostics after a partial Provider refresh', async () => {
    const file = mocks.files[0];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      quotaInventoryObserved: false,
      fetchedAtMs: 2_000,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 20,
          resetLabel: 'Mon',
        },
      ],
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 2_000,
      from_ms: 0,
      to_ms: 2_000,
      items: [
        {
          event_hash: 'same-time-partial-header',
          timestamp_ms: 2_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_error_kind: 'auth',
          header_error_code: 'invalid_api_key',
          header_quota_used_percent: 100,
          header_quota_recover_at_ms: 9_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_limited');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');

    const searchInput = findInputByAriaLabel(renderer, 'accounts.search_label');
    await act(async () => {
      searchInput.props.onChange({ target: { value: 'invalid_api_key' } });
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('reuses initial Codex Header evidence when filtering by quota window', async () => {
    mocks.files = [
      makeCodexFile('weekly.json', 'weekly-auth', 'weekly@example.com'),
      makeCodexFile('available.json', 'available-auth', 'available@example.com'),
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 1_700_000_000_000,
      from_ms: 0,
      to_ms: 1_700_000_000_000,
      items: [
        {
          event_hash: 'weekly-limit',
          timestamp_ms: 1_700_000_000_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'weekly.json',
          auth_index: 'weekly-auth',
          account_snapshot: 'weekly@example.com',
          auth_provider_snapshot: 'codex',
          response_metadata: {
            quota: {
              rate_limit_reached_type: 'secondary',
              reached_window_kind: 'weekly',
              reached_window_source: 'secondary',
              recover_at_ms: 1_700_604_800_000,
            },
            errors: {
              kind: 'rate_limit',
              code: 'usage_limit_reached',
            },
          },
        },
        {
          event_hash: 'expired-weekly-limit',
          timestamp_ms: 1_699_000_000_000,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'available.json',
          auth_index: 'available-auth',
          account_snapshot: 'available@example.com',
          auth_provider_snapshot: 'codex',
          response_metadata: {
            quota: {
              rate_limit_reached_type: 'secondary',
              reached_window_kind: 'weekly',
              reached_window_source: 'secondary',
              recover_at_ms: 1_699_999_999_999,
            },
            errors: {
              kind: 'rate_limit',
              code: 'usage_limit_reached',
            },
          },
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(1);

    const statusSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.status_filter');
    if (!statusSelect) throw new Error('Accounts status filter not found');
    await act(async () => {
      statusSelect.props.onChange('weekly_limited');
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(1);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[0]),
      })
    ).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(0);
  });

  it('offers the unconfirmed status filter with the metric label', async () => {
    const renderer = await renderAccountsPage();
    await flushPromises();

    const statusSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.status_filter');
    if (!statusSelect) throw new Error('Accounts status filter not found');

    expect(statusSelect.props.options).toEqual(
      expect.arrayContaining([{ value: 'unconfirmed', label: 'accounts.metric_unconfirmed' }])
    );
  });

  it('loads request evidence for every account before applying the problem filter', async () => {
    mocks.files = Array.from({ length: 201 }, (_, index) =>
      makeCodexFile(
        `credential-${String(index + 1).padStart(3, '0')}.json`,
        `auth-${index + 1}`,
        `account-${index + 1}@example.com`
      )
    );
    const problemFile = mocks.files[200];
    const problemRowKey = getAuthFileSelectionKey(problemFile);
    mocks.location = { pathname: '/accounts', search: '?status=problem' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockImplementation(
      async (_base, _managementKey, request: AccountHistoryRequestForTest) => {
        const targets = request.accounts as Array<{ row_key?: string }>;
        return makeAccountHistoryResponse(
          targets.some((target) => target.row_key === problemRowKey)
            ? [
                {
                  row_key: problemRowKey,
                  account_key: 'problem-account',
                  matched: true,
                  total_requests: 1,
                  success_calls: 0,
                  failure_calls: 1,
                  total_tokens: 0,
                  total_cost: 0,
                  success_rate: 0,
                  first_seen_ms: 2_000,
                  last_seen_ms: 2_000,
                  latest_request: {
                    timestamp_ms: 2_000,
                    failed: true,
                    fail_status_code: 401,
                  },
                  recent_requests: [
                    {
                      timestamp_ms: 2_000,
                      failed: true,
                      fail_status_code: 401,
                    },
                  ],
                  sync_status: 'ready',
                },
              ]
            : []
        );
      }
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    const historyRequests = mocks.getAccountHistory.mock.calls.map(
      (call) => call[2] as AccountHistoryRequestForTest
    );
    expect(historyRequests).toHaveLength(2);
    expect(historyRequests.every((request) => request.accounts.length <= 200)).toBe(true);
    expect(historyRequests.flatMap((request) => request.accounts)).toHaveLength(201);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': problemRowKey,
      })
    ).toHaveLength(1);
    expect(getAccountListItemTexts(renderer).join('\n')).toContain('accounts.health_reauth');
  });

  it('limits full account-history loading to two concurrent batches', async () => {
    mocks.files = Array.from({ length: 601 }, (_, index) =>
      makeCodexFile(
        `credential-${String(index + 1).padStart(3, '0')}.json`,
        `auth-${index + 1}`,
        `account-${index + 1}@example.com`
      )
    );
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const batchResponses = Array.from({ length: 4 }, () =>
      createDeferred<AccountHistoryResponseForTest>()
    );
    let nextBatchIndex = 0;
    let activeRequests = 0;
    let peakActiveRequests = 0;
    mocks.getAccountHistory.mockImplementation(() => {
      const batchIndex = nextBatchIndex;
      nextBatchIndex += 1;
      activeRequests += 1;
      peakActiveRequests = Math.max(peakActiveRequests, activeRequests);
      return batchResponses[batchIndex].promise.finally(() => {
        activeRequests -= 1;
      });
    });

    await renderAccountsPage();
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);
    expect(peakActiveRequests).toBe(2);

    await act(async () => {
      batchResponses[0].resolve(makeAccountHistoryResponse([]));
      batchResponses[1].resolve(makeAccountHistoryResponse([]));
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(4);
    expect(peakActiveRequests).toBe(2);

    await act(async () => {
      batchResponses[2].resolve(makeAccountHistoryResponse([]));
      batchResponses[3].resolve(makeAccountHistoryResponse([]));
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    const requests = mocks.getAccountHistory.mock.calls.map(
      (call) => call[2] as AccountHistoryRequestForTest
    );
    expect(requests.map((request) => request.accounts.length)).toEqual([200, 200, 200, 1]);
    expect(activeRequests).toBe(0);
    expect(peakActiveRequests).toBe(2);
  });

  it('offers and applies the unknown plan filter', async () => {
    mocks.files = [
      {
        ...makeCodexFile('plus.json', 'plus-auth', 'plus@example.com'),
        planType: 'plus',
      } as AuthFileItem,
      makeCodexFile('unknown.json', 'unknown-auth', 'unknown@example.com'),
    ];

    const renderer = await renderAccountsPage();
    const planSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.plan_filter');
    if (!planSelect) throw new Error('Accounts plan filter not found');

    expect(planSelect.props.options).toContainEqual({
      value: 'unknown',
      label: 'Unknown plan',
    });
    await act(async () => {
      planSelect.props.onChange('unknown');
      await Promise.resolve();
    });

    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[0]),
      })
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({
        'data-account-card': getAuthFileSelectionKey(mocks.files[1]),
      })
    ).toHaveLength(1);
  });

  it('keeps a stale selected plan option visible when its account row disappears', async () => {
    const claudeFile = {
      name: 'claude-pro.json',
      type: 'claude',
      provider: 'claude',
      account: 'claude@example.com',
      id_token: { planType: 'plan_pro' },
      disabled: false,
    } as AuthFileItem;
    const codexFile = {
      ...makeCodexFile('codex-pro.json', 'codex-auth', 'codex@example.com'),
      planType: 'pro',
    } as AuthFileItem;
    mocks.files = [claudeFile, codexFile];

    const renderer = await renderAccountsPage();
    const getPlanSelect = () => {
      const select = renderer.root
        .findAllByType(Select)
        .find((node) => node.props.ariaLabel === 'accounts.plan_filter');
      if (!select) throw new Error('Accounts plan filter not found');
      return select;
    };

    await act(async () => {
      getPlanSelect().props.onChange('pro');
      await Promise.resolve();
    });
    expect(getPlanSelect().props.value).toBe('pro');
    expect(getPlanSelect().props.options).toContainEqual({ value: 'pro', label: 'Pro' });
    expect(getAccountListItemTexts(renderer)).toHaveLength(1);
    expect(getAccountListItemTexts(renderer)[0]).toContain('claude-pro.json');

    mocks.files = [codexFile];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    const updatedSelect = getPlanSelect();
    expect(updatedSelect.props.value).toBe('pro');
    expect(updatedSelect.props.options).toContainEqual({ value: 'pro', label: 'Pro' });
    expect(updatedSelect.props.options).not.toContainEqual({ value: 'pro', label: 'Pro 20x' });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('keeps a scoped unknown filter readable after its account row disappears', async () => {
    const antigravityFile = {
      name: 'antigravity-future.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-auth',
      account: 'antigravity@example.com',
      planType: 'Antigravity Future',
      disabled: false,
    } as AuthFileItem;
    mocks.files = [antigravityFile];

    const renderer = await renderAccountsPage();
    const getPlanSelect = () => {
      const select = renderer.root
        .findAllByType(Select)
        .find((node) => node.props.ariaLabel === 'accounts.plan_filter');
      if (!select) throw new Error('Accounts plan filter not found');
      return select;
    };
    const canonical = 'unknown:antigravity:antigravity future';

    await act(async () => {
      getPlanSelect().props.onChange(canonical);
      await Promise.resolve();
    });
    expect(getPlanSelect().props.value).toBe(canonical);
    expect(getPlanSelect().props.options).toContainEqual({
      value: canonical,
      label: 'Antigravity Future',
    });

    mocks.files = [makeCodexFile('other.json', 'other-auth', 'other@example.com')];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    const updatedSelect = getPlanSelect();
    expect(updatedSelect.props.value).toBe(canonical);
    const selectedOption = updatedSelect.props.options.find(
      (option: { value: string }) => option.value === canonical
    );
    expect(selectedOption?.label).toBe('antigravity future');
    expect(selectedOption?.label).not.toContain('unknown:antigravity:');
  });

  it('updates the accounts view query when switching views', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });

    expect(mocks.navigate).toHaveBeenCalledWith(
      { pathname: '/accounts', search: '?view=health&healthMode=local' },
      { replace: false }
    );
  });

  it('keeps credential list filters outside the workspace navigation panel', async () => {
    const renderer = await renderAccountsPage();
    const tabs = renderer.root.find((node) => node.props['aria-label'] === 'accounts.tabs_label');
    const navigationPanel = findAncestorByType(tabs, 'section');

    expect(
      navigationPanel.findAll(
        (node) => node.type === 'input' && node.props['aria-label'] === 'accounts.search_label'
      )
    ).toHaveLength(0);
    expect(
      renderer.root.findAll(
        (node) => node.type === 'input' && node.props['aria-label'] === 'accounts.search_label'
      )
    ).toHaveLength(1);
  });

  it('keeps the credential health mode in the Accounts URL', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=local' };
    await renderAccountsPage();

    expect(mocks.lastHealthWorkspaceProps?.mode).toBe('local');
    mocks.navigate.mockClear();

    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onModeChange('server');
      await Promise.resolve();
    });

    expect(mocks.lastHealthWorkspaceProps?.mode).toBe('server');
    expect(mocks.navigate).toHaveBeenCalledWith(
      { pathname: '/accounts', search: '?view=health&healthMode=server' },
      { replace: true }
    );
  });

  it('keeps syncing health mode after React Router and hashchange apply the same URL', async () => {
    const windowEvents = new EventTarget();
    const location = { hash: '#/accounts?view=health&healthMode=local' };
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      location,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
        clear: () => storage.clear(),
      },
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    });
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=local' };
    const renderer = await renderAccountsPage();

    try {
      await act(async () => {
        mocks.lastHealthWorkspaceProps?.onModeChange('server');
        await Promise.resolve();
      });

      mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=server' };
      location.hash = '#/accounts?view=health&healthMode=server';
      await act(async () => {
        renderer.update(<AccountsPage />);
        await Promise.resolve();
      });
      await act(async () => {
        windowEvents.dispatchEvent(new Event('hashchange'));
        await Promise.resolve();
      });
      mocks.navigate.mockClear();

      await act(async () => {
        mocks.lastHealthWorkspaceProps?.onModeChange('local');
        await Promise.resolve();
      });

      expect(mocks.navigate).toHaveBeenCalledWith(
        { pathname: '/accounts', search: '?view=health&healthMode=local' },
        { replace: true }
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens the exact shared credential from an inspection result', async () => {
    mocks.files = [
      makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
    ];
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=local' };
    await renderAccountsPage();
    const healthWorkspace = mocks.lastHealthWorkspaceProps;
    mocks.navigate.mockClear();

    await act(async () => {
      healthWorkspace?.onOpenCredential({
        fileName: 'shared-codex.json',
        authIndex: 'auth-2',
      });
      await Promise.resolve();
    });

    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/accounts',
        search: '?account=shared-codex.json%00auth-2&tab=diagnostics',
      },
      { replace: false }
    );
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      'accounts.inspection_credential_not_found',
      'warning'
    );
  });

  it('does not guess between shared credentials when inspection identity is incomplete', async () => {
    mocks.files = [
      makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
    ];
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=local' };
    await renderAccountsPage();
    mocks.navigate.mockClear();

    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onOpenCredential({
        fileName: 'shared-codex.json',
        authIndex: null,
      });
      await Promise.resolve();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.inspection_credential_not_found',
      'warning'
    );
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it.each(['table', 'grid'])(
    'keeps a single row status toggle scoped in %s layout',
    async (layout) => {
      mocks.location = { pathname: '/accounts', search: `?layout=${layout}` };
      const pending = createDeferred<undefined>();
      mocks.batchSetStatus.mockReturnValueOnce(pending.promise);
      const renderer = await renderAccountsPage();
      mocks.loadFiles.mockClear();
      mocks.deselectAll.mockClear();
      const statusToggle = () =>
        renderer.root
          .findAllByType(ToggleSwitch)
          .find((node) => node.props.ariaLabel === 'auth_files.status_toggle_label')!;

      await act(async () => {
        statusToggle().props.onChange(false);
      });

      expect(mocks.batchSetStatus).toHaveBeenCalledExactlyOnceWith(
        [getAuthFilePatchTarget(mocks.files[0])],
        false
      );
      expect(statusToggle().props.disabled).toBe(true);
      await act(async () => {
        pending.resolve(undefined);
      });

      expect(mocks.loadFiles).not.toHaveBeenCalled();
      expect(mocks.deselectAll).toHaveBeenCalledTimes(1);
      expect(statusToggle().props.disabled).toBe(false);
    }
  );

  it.each([true, false])(
    'keeps the full reload for a multi-row status action with enabled=%s',
    async (enabled) => {
      mocks.files = [
        makeCodexFile('first.json', 'auth-1', 'first@example.com'),
        makeCodexFile('second.json', 'auth-2', 'second@example.com'),
      ];
      mocks.selectedFiles = new Set(mocks.files.map(getAuthFileSelectionKey));
      mocks.selectionCount = 2;
      const renderer = await renderAccountsPage();
      mocks.loadFiles.mockClear();
      mocks.deselectAll.mockClear();

      await act(async () => {
        await findButtonByText(
          renderer,
          enabled ? 'accounts.enable' : 'accounts.disable'
        ).props.onClick();
      });

      expect(mocks.batchSetStatus).toHaveBeenCalledExactlyOnceWith(
        mocks.files.map(getAuthFilePatchTarget),
        enabled
      );
      expect(mocks.loadFiles).toHaveBeenCalledTimes(1);
      expect(mocks.deselectAll).toHaveBeenCalledTimes(1);
    }
  );

  it('patches Codex websockets through auth-index aware batch fields', async () => {
    mocks.selectedFiles = new Set(['codex.json\u0000auth-1']);
    mocks.selectionCount = 1;
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findBatchMoreItem(renderer, 'websockets-enable').onClick();
    });

    expect(mocks.batchPatchFields).toHaveBeenCalledWith([getAuthFilePatchTarget(mocks.files[0])], {
      websockets: true,
    });
  });

  it('disables batch delete for partial shared auth-file selections', async () => {
    mocks.files = [
      makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
    ];
    mocks.selectedFiles = new Set(['shared-codex.json\u0000auth-1']);
    mocks.selectionCount = 1;

    const renderer = await renderAccountsPage();
    const batchMoreMenu = renderer.root
      .findAllByType(DropdownMenu)
      .find((node) => node.props.ariaLabel === 'accounts.batch_more');
    const deleteItem = batchMoreMenu?.props.items.find(
      (item: { key?: string }) => item.key === 'delete'
    );

    expect(deleteItem?.disabled).toBe(true);

    await act(async () => {
      deleteItem?.onClick?.();
    });

    expect(mocks.batchDelete).not.toHaveBeenCalled();
  });

  it('passes a file-scoped preview into the single batch delete confirmation', async () => {
    mocks.selectedFiles = new Set(['codex.json\u0000auth-1']);
    mocks.selectionCount = 1;

    const renderer = await renderAccountsPage();
    const deleteItem = findBatchMoreItem(renderer, 'delete');

    await act(async () => {
      deleteItem.onClick();
    });

    expect(mocks.batchDelete).toHaveBeenCalledTimes(1);
    expect(mocks.batchDelete.mock.calls[0]?.[0]).toEqual([mocks.files[0]]);
    const options = mocks.batchDelete.mock.calls[0]?.[1] as
      | { message?: unknown; confirmText?: string }
      | undefined;
    expect(options?.confirmText).toBe('common.delete');
    expect(
      isValidElement<{
        summary: string;
        warning: string;
        fileNames: string[];
      }>(options?.message)
    ).toBe(true);
    if (
      !isValidElement<{
        summary: string;
        warning: string;
        fileNames: string[];
      }>(options?.message)
    ) {
      throw new Error('Expected batch delete preview element');
    }
    expect(options.message.props.summary).toContain('accounts.batch_delete_preview_summary');
    expect(options.message.props.warning).toContain('accounts.batch_delete_preview_file_scope');
    expect(options.message.props.fileNames).toContain('codex.json');
  });

  it('keeps runtime Aistudio model discovery available', async () => {
    mocks.files = [
      {
        name: 'runtime-aistudio.json',
        type: 'aistudio',
        provider: 'aistudio',
        runtimeOnly: true,
        disabled: false,
      } as AuthFileItem,
    ];

    const renderer = await renderAccountsPage();
    const modelsButton = findAccountCardButtonByAriaLabel(
      renderer,
      getAuthFileSelectionKey(mocks.files[0]),
      'auth_files.models_button'
    );

    expect(modelsButton.props.disabled).toBe(false);
    await act(async () => {
      modelsButton.props.onClick();
    });
    expect(mocks.showModels).toHaveBeenCalledWith(mocks.files[0]);
  });

  it('opens the configuration tab from the row settings action', async () => {
    const rowKey = getAuthFileSelectionKey(mocks.files[0]);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        rowKey,
        'accounts.detail_tab_config'
      ).props.onClick();
      await Promise.resolve();
    });

    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props['aria-selected']
    ).toBe(true);
    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/accounts',
        search: '?account=codex.json%00auth-1&tab=config',
      },
      { replace: true }
    );
  });

  it('falls the removed quota workspace back to the credential list', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=quota' };

    const renderer = await renderAccountsPage();

    expect(
      renderer.root.findAllByProps({ 'data-account-card': 'codex.json\u0000auth-1' })
    ).toHaveLength(1);
    expect(findHostButtonByText(renderer, 'accounts.tab_accounts').props['aria-selected']).toBe(
      true
    );
    expect(treeText(renderer)).not.toContain('accounts.tab_quota');
    expect(treeText(renderer)).not.toContain('accounts.tab_value');
    expect(mocks.navigate).toHaveBeenCalledWith(
      { pathname: '/accounts', search: '' },
      { replace: true }
    );
  });

  it('uses a newer successful request instead of a stale local inspection conclusion', async () => {
    mocks.location = { pathname: '/accounts', search: '' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (!analyticsRequest.include?.events_page) return makeEmptyAnalyticsResponse();
        return {
          generated_at_ms: 10_000,
          granularity: 'day',
          events: {
            items: [makeAnalyticsEvent({ timestamp_ms: 9_000, failed: false })],
            next_before_ms: 0,
            has_more: false,
            total_count: 1,
          },
        };
      }
    );
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'codex.json\u0000auth-1',
          account_key: 'codex@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 1,
          failure_calls: 0,
          total_tokens: 10,
          total_cost: 0.01,
          success_rate: 1,
          first_seen_ms: 9_000,
          last_seen_ms: 9_000,
          latest_request: { timestamp_ms: 9_000, failed: false },
          recent_requests: [{ timestamp_ms: 9_000, failed: false }],
          sync_status: 'ready',
        },
      ])
    );
    mocks.localInspection = {
      savedAt: 300,
      logs: [],
      logsCollapsed: true,
      actionFilter: 'all',
      connectionFingerprint: 'http://manager.local:18317:manager-key',
      result: {
        settings: {},
        files: mocks.files,
        startedAt: 100,
        finishedAt: 200,
        summary: {
          totalFiles: 1,
          probeSetCount: 1,
          sampledCount: 1,
          disabledCount: 0,
          enabledCount: 0,
          deleteCount: 0,
          disableCount: 0,
          enableCount: 0,
          reauthCount: 1,
          keepCount: 0,
          usedPercentThreshold: 100,
          sampled: false,
          plannedActionPreview: [],
        },
        results: [
          {
            key: 'codex.json\u0000auth-1',
            fileName: 'codex.json',
            displayAccount: 'codex@example.com',
            authIndex: 'auth-1',
            accountId: null,
            provider: 'codex',
            disabled: false,
            autoRecoverOwned: false,
            status: 'error',
            state: 'error',
            raw: mocks.files[0],
            action: 'reauth',
            actionReason: 'expired token',
            statusCode: 401,
            usedPercent: null,
            isQuota: false,
            autoRecoverEligible: false,
            error: 'expired token',
            actionHandled: false,
          },
        ],
      },
    };

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_available');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      renderer.root.findByProps({ 'data-diagnostic-evidence-status': 'current' })
    ).toBeDefined();
    expect(treeText(renderer)).toContain('accounts.recommend_normal');
    expect(treeText(renderer)).toContain('accounts.latest_request_time_title');
    expect(treeText(renderer)).not.toContain('accounts.detail_diagnostic_reinspect');
    expect(treeText(renderer)).toContain('expired token');
    expect(treeText(renderer)).toContain('accounts.action_reauth');
    expect(treeText(renderer)).toContain('accounts.inspection_source_local');
  });

  it('does not resurrect an already executed reauth inspection in account status', async () => {
    mocks.localInspection = {
      savedAt: 300,
      logs: [],
      logsCollapsed: true,
      actionFilter: 'all',
      connectionFingerprint: 'http://manager.local:18317:manager-key',
      result: {
        settings: {},
        files: mocks.files,
        startedAt: 100,
        finishedAt: 200,
        summary: {
          totalFiles: 1,
          probeSetCount: 1,
          sampledCount: 1,
          disabledCount: 0,
          enabledCount: 0,
          deleteCount: 0,
          disableCount: 0,
          enableCount: 0,
          reauthCount: 1,
          keepCount: 0,
          usedPercentThreshold: 100,
          sampled: false,
          plannedActionPreview: [],
        },
        results: [
          {
            key: 'codex.json\u0000auth-1',
            fileName: 'codex.json',
            displayAccount: 'codex@example.com',
            authIndex: 'auth-1',
            accountId: null,
            provider: 'codex',
            disabled: false,
            autoRecoverOwned: false,
            status: 'error',
            state: 'error',
            raw: mocks.files[0],
            action: 'reauth',
            actionReason: 'expired token',
            statusCode: 401,
            usedPercent: null,
            isQuota: false,
            autoRecoverEligible: false,
            error: 'expired token',
            actionHandled: true,
          },
        ],
      },
    };

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');

    const operationalSelect = renderer.root
      .findAllByType(Select)
      .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
    if (!operationalSelect) throw new Error('Accounts operational filter not found');
    await act(async () => {
      operationalSelect.props.onChange('reauth');
      await Promise.resolve();
    });
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(0);
  });

  it('keeps an OAuth-completed inspection suppressed after Accounts remounts', async () => {
    const windowEvents = new EventTarget();
    const localStorageValues = new Map<string, string>();
    const sessionStorageValues = new Map<string, string>();
    const createStorage = (values: Map<string, string>) => ({
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear(),
    });
    vi.stubGlobal('window', {
      location: { hash: '' },
      history: { state: null },
      localStorage: createStorage(localStorageValues),
      sessionStorage: createStorage(sessionStorageValues),
      addEventListener: windowEvents.addEventListener.bind(windowEvents),
      removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    });

    const xaiFile = {
      name: 'xai.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-auth-1',
      account: 'xai@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [xaiFile];
    mocks.localInspection = {
      savedAt: 300,
      logs: [],
      logsCollapsed: true,
      actionFilter: 'all',
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      result: {
        settings: {},
        files: [xaiFile],
        startedAt: 100,
        finishedAt: 200,
        summary: {
          totalFiles: 1,
          probeSetCount: 1,
          sampledCount: 1,
          disabledCount: 0,
          enabledCount: 0,
          deleteCount: 0,
          disableCount: 0,
          enableCount: 0,
          reauthCount: 1,
          keepCount: 0,
          usedPercentThreshold: 100,
          sampled: false,
          plannedActionPreview: [],
        },
        results: [
          {
            key: 'xai.json\u0000xai-auth-1',
            fileName: 'xai.json',
            displayAccount: 'xai@example.com',
            authIndex: null,
            accountId: null,
            provider: 'xai',
            disabled: false,
            autoRecoverOwned: false,
            status: 'error',
            state: 'error',
            raw: xaiFile,
            action: 'reauth',
            actionReason: 'expired token',
            statusCode: 401,
            usedPercent: null,
            isQuota: false,
            autoRecoverEligible: false,
            error: 'expired token',
            actionHandled: false,
          },
        ],
      },
    };

    const firstRenderer = await renderAccountsPage();
    await flushPromises();
    const selectionKey = 'xai.json\u0000xai-auth-1';
    expect(readText(findAccountCardByKey(firstRenderer, selectionKey))).toContain(
      'accounts.health_reauth'
    );

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        firstRenderer,
        selectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
      await Promise.resolve();
    });

    const navigateCalls = mocks.navigate.mock.calls;
    const oauthPath = navigateCalls[navigateCalls.length - 1]?.[0];
    expect(oauthPath).toEqual(
      expect.stringMatching(/^\/oauth\?accountReauth=.+#oauth-provider-xai$/)
    );
    const sessionId =
      typeof oauthPath === 'string'
        ? readAccountOAuthReauthSessionId(new URL(oauthPath, 'http://localhost').search)
        : null;
    expect(sessionId).not.toBeNull();
    expect(
      completeAccountOAuthReauthSession({
        connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
        oauthProvider: 'xai',
        sessionId,
        completedAtMs: 400,
      })
    ).toBe(true);

    await act(async () => {
      firstRenderer.unmount();
    });
    mountedAccountsRenderers.delete(firstRenderer);

    const secondRenderer = await renderAccountsPage();
    await flushPromises();
    const remountedCardText = readText(findAccountCardByKey(secondRenderer, selectionKey));
    expect(remountedCardText).not.toContain('accounts.health_reauth');
    expect(remountedCardText).not.toContain('expired token');
  });

  it('uses a newer healthy inspection to retire an older authentication Header', async () => {
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 300,
      from_ms: 0,
      to_ms: 300,
      items: [
        {
          event_hash: 'older-auth-header',
          timestamp_ms: 100,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_error_kind: 'auth',
          header_error_code: 'invalid_api_key',
        },
      ],
    });
    mocks.localInspection = {
      savedAt: 300,
      logs: [],
      logsCollapsed: true,
      actionFilter: 'all',
      connectionFingerprint: 'http://manager.local:18317:manager-key',
      result: {
        settings: {},
        files: mocks.files,
        startedAt: 150,
        finishedAt: 200,
        summary: {
          totalFiles: 1,
          probeSetCount: 1,
          sampledCount: 1,
          disabledCount: 0,
          enabledCount: 0,
          deleteCount: 0,
          disableCount: 0,
          enableCount: 0,
          reauthCount: 0,
          keepCount: 1,
          usedPercentThreshold: 100,
          sampled: false,
          plannedActionPreview: [],
        },
        results: [
          {
            key: 'codex.json\u0000auth-1',
            fileName: 'codex.json',
            displayAccount: 'codex@example.com',
            authIndex: 'auth-1',
            accountId: null,
            provider: 'codex',
            disabled: false,
            autoRecoverOwned: false,
            status: 'ok',
            state: 'ok',
            raw: mocks.files[0],
            action: 'keep',
            actionReason: 'healthy',
            statusCode: 200,
            usedPercent: 20,
            isQuota: false,
            autoRecoverEligible: false,
            error: '',
            errorKind: 'inference_healthy',
            actionHandled: false,
          },
        ],
      },
    };

    const renderer = await renderAccountsPage();
    await flushPromises();

    const accountCard = renderer.root.findByProps({
      'data-account-card': 'codex.json\u0000auth-1',
    });
    expect(readText(accountCard)).toContain('accounts.health_available');
    expect(readText(accountCard)).not.toContain('accounts.health_reauth');
  });

  it('translates inspection reason keys before rendering them', async () => {
    const originalT = mocks.t;
    mocks.t = (key: string, options?: Record<string, unknown>) => {
      if (key.startsWith('monitoring.')) return `translated:${key}`;
      return originalT(key, options);
    };
    mocks.location = { pathname: '/accounts', search: '' };
    mocks.localInspection = {
      savedAt: 300,
      logs: [],
      logsCollapsed: true,
      actionFilter: 'all',
      connectionFingerprint: 'http://manager.local:18317:manager-key',
      result: {
        settings: {},
        files: mocks.files,
        startedAt: 100,
        finishedAt: 200,
        summary: {
          totalFiles: 1,
          probeSetCount: 1,
          sampledCount: 1,
          disabledCount: 0,
          enabledCount: 0,
          deleteCount: 0,
          disableCount: 0,
          enableCount: 0,
          reauthCount: 0,
          keepCount: 1,
          usedPercentThreshold: 100,
          sampled: false,
          plannedActionPreview: [],
        },
        results: [
          {
            key: 'codex.json\u0000auth-1',
            fileName: 'codex.json',
            displayAccount: 'codex@example.com',
            authIndex: 'auth-1',
            accountId: null,
            provider: 'codex',
            disabled: false,
            autoRecoverOwned: false,
            status: 'ok',
            state: 'ok',
            raw: mocks.files[0],
            action: 'keep',
            actionReason: 'monitoring.xai_inspection_reason_billing_healthy',
            statusCode: 200,
            usedPercent: null,
            isQuota: false,
            autoRecoverEligible: false,
            error: '',
            actionHandled: false,
          },
        ],
      },
    };

    try {
      const renderer = await renderAccountsPage();
      await flushPromises();

      await act(async () => {
        findDetailButtonByName(renderer, 'codex.json').props.onClick();
      });
      await act(async () => {
        findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      });

      expect(treeText(renderer)).toContain(
        'translated:monitoring.xai_inspection_reason_billing_healthy'
      );
    } finally {
      mocks.t = originalT;
    }
  });

  it('ignores stale Manager inspection responses after the CPA connection changes', async () => {
    mocks.location = { pathname: '/accounts', search: '' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const run: CodexInspectionRun = {
      id: 7,
      triggerType: 'manual',
      status: 'completed',
      startedAtMs: 100,
      finishedAtMs: 200,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 0,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 0,
      enableCount: 0,
      reauthCount: 1,
      keepCount: 0,
      createdAtMs: 100,
      updatedAtMs: 200,
    };
    const makeInspectionResult = (id: number, account: string): CodexInspectionResult => ({
      id,
      runId: 7,
      accountKey: account,
      fileName: 'codex.json',
      displayAccount: account,
      authIndex: 'auth-1',
      provider: 'codex',
      disabled: false,
      action: 'reauth',
      actionReason: `${account} reason`,
      statusCode: 401,
      isQuota: false,
      createdAtMs: 200,
    });
    const firstDetail = createDeferred<{
      run: typeof run;
      results: ReturnType<typeof makeInspectionResult>[];
    }>();
    mocks.listCodexInspectionRuns.mockResolvedValue({ items: [run] });
    mocks.getCodexInspectionRun
      .mockImplementationOnce(() => firstDetail.promise)
      .mockResolvedValue({ run, results: [makeInspectionResult(2, 'new-connection@example.com')] });

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(mocks.getCodexInspectionRun).toHaveBeenCalledTimes(1);

    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.getCodexInspectionRun).toHaveBeenCalledTimes(2);

    firstDetail.resolve({ run, results: [makeInspectionResult(1, 'old-connection@example.com')] });
    await flushPromises();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });

    expect(treeText(renderer)).toContain('new-connection@example.com reason');
    expect(treeText(renderer)).not.toContain('old-connection@example.com reason');
  });

  it('reconciles a healthy inspection over older quota, cooldown, and action evidence', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const inspectionAtMs = 1_700_000_010_000;
    Object.assign(file, {
      disabled: true,
      statusMessage: 'token_expired',
      errorStatus: 401,
      statusCode: 401,
      updatedAtMs: inspectionAtMs - 1_000,
    });
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 100,
          resetLabel: 'old reset',
        },
      ],
      error: 'HTTP 401',
      errorStatus: 401,
      failedAtMs: 1_000,
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      {
        authFileName: file.name,
        authIndex: String(file.authIndex ?? ''),
        disabledAtMs: 1_000,
        recoverAtMs: 10_000,
      },
    ]);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [
        {
          id: 1,
          actionType: 'disable',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'old credential evidence',
          firstSeenAtMs: 1_000,
          lastSeenAtMs: 1_000,
          hitCount: 1,
          createdAtMs: 1_000,
          updatedAtMs: 1_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    const snapshot = makeInspectionSnapshot(
      [file],
      [
        {
          action: 'enable',
          actionStatus: 'success',
          executedAction: 'enable',
          disabled: false,
          statusCode: 200,
          usedPercent: 30,
          quotaWindows: [
            {
              id: 'weekly',
              labelKey: 'codex_quota.secondary_window',
              usedPercent: 30,
              resetLabel: 'next week',
              resetAtMs: 20_000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 604_800,
            },
          ],
        },
      ],
      inspectionAtMs
    );
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(snapshot);
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    const cardText = getAccountCardText(renderer, selectionKey);
    expect(cardText).toContain('accounts.health_available');
    expect(cardText).not.toContain('accounts.health_reauth');
    expect(cardText).not.toContain('accounts.health_disabled');
    expect(cardText).not.toContain('accounts.health_weekly_exhausted');

    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(0);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          usedPercent: 30,
          resetAtMs: 20_000,
          resetAccuracy: 'exact',
        }),
      ])
    );
  });

  it('lets an explicitly empty server inspection inventory clear an older exhausted state', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const inspectionAtMs = 1_700_000_010_000;
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 100,
          resetLabel: 'old reset',
        },
      ],
      quotaInventoryObserved: true,
      fetchedAtMs: inspectionAtMs - 1_000,
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              statusCode: 200,
              usedPercent: undefined,
              quotaWindows: [],
              quotaInventoryObserved: true,
            },
          ],
          inspectionAtMs
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    const cardText = getAccountCardText(renderer, selectionKey);
    expect(cardText).toContain('accounts.health_available');
    expect(cardText).not.toContain('accounts.health_exhausted');
    expect(cardText).not.toContain('accounts.health_weekly_exhausted');
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows).toEqual([]);
  });

  it('retains an older permission review candidate after newer healthy inspection evidence', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [
        {
          id: 2,
          actionType: 'review',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'permission review required',
          firstSeenAtMs: 1_000,
          lastSeenAtMs: 1_000,
          hitCount: 1,
          createdAtMs: 1_000,
          updatedAtMs: 1_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot([file], [{ action: 'keep', statusCode: 200 }], 2_000)
      );
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_available');
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await flushPromises();

    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(1);
    expect(treeText(renderer)).toContain('accounts.detail_overview_attention_candidates');
  });

  it('keeps quota actions when a newer inspection only supersedes authentication actions', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=diagnostics`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [
        {
          id: 3,
          actionType: 'reauth',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'old authentication evidence',
          firstSeenAtMs: 1_000,
          lastSeenAtMs: 1_000,
          hitCount: 1,
          createdAtMs: 1_000,
          updatedAtMs: 1_000,
        },
        {
          id: 4,
          actionType: 'disable',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'independent quota evidence',
          firstSeenAtMs: 1_000,
          lastSeenAtMs: 1_000,
          hitCount: 1,
          createdAtMs: 1_000,
          updatedAtMs: 1_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          2_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });

    expect(
      renderer.root.findByType(AccountDiagnosticsTab).props.detailView.strategy.actionCandidates
    ).toEqual([expect.objectContaining({ id: 4, actionType: 'disable' })]);
  });

  it('reconciles healthy Header evidence over older inspection and operational evidence', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const observedAtMs = Date.now();
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: observedAtMs,
      from_ms: observedAtMs - 1_000,
      to_ms: observedAtMs,
      items: [
        {
          event_hash: 'healthy-header-evidence',
          timestamp_ms: observedAtMs,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: file.name,
          auth_index: String(file.authIndex ?? ''),
          account_snapshot: String(file.account ?? ''),
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 30,
          header_quota_recover_at_ms: observedAtMs + 5 * 60 * 60 * 1_000,
        },
      ],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      {
        authFileName: file.name,
        authIndex: String(file.authIndex ?? ''),
        disabledAtMs: observedAtMs - 2_000,
        recoverAtMs: observedAtMs + 10_000,
      },
    ]);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [
        {
          id: 1,
          actionType: 'disable',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'old credential evidence',
          firstSeenAtMs: observedAtMs - 2_000,
          lastSeenAtMs: observedAtMs - 2_000,
          hitCount: 1,
          createdAtMs: observedAtMs - 2_000,
          updatedAtMs: observedAtMs - 2_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          observedAtMs - 1_000
        )
      );
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    const cardText = getAccountCardText(renderer, selectionKey);
    expect(cardText).toContain('accounts.health_available');
    expect(cardText).not.toContain('accounts.health_reauth');
    expect(cardText).not.toContain('accounts.health_weekly_exhausted');

    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(0);
    expect(treeText(renderer)).not.toContain('accounts.detail_overview_basis_cooldown');
  });

  it.each([
    ['plan-only', { header_quota_plan_type: 'plus' }],
    [
      'generic upstream error',
      { header_error_kind: 'upstream_error', header_error_code: 'bad_gateway' },
    ],
  ])(
    'does not let newer %s Header metadata clear an older reauth result',
    async (_label, metadata) => {
      const file = mocks.files[0];
      const selectionKey = getAuthFileSelectionKey(file);
      const observedAtMs = Date.now();
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: true,
      };
      mocks.getHeaderSnapshots.mockResolvedValue({
        generated_at_ms: observedAtMs,
        from_ms: observedAtMs - 1_000,
        to_ms: observedAtMs,
        items: [
          {
            event_hash: `weak-header-${_label}`,
            timestamp_ms: observedAtMs,
            auth_file_snapshot: file.name,
            auth_index: String(file.authIndex ?? ''),
            account_snapshot: String(file.account ?? ''),
            auth_provider_snapshot: 'codex',
            ...metadata,
          },
        ],
      });

      const renderer = await renderAccountsPage();
      await flushPromises();
      await act(async () => {
        findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
      });
      await act(async () => {
        mocks.lastHealthWorkspaceProps?.onSnapshotChange(
          makeInspectionSnapshot(
            [file],
            [
              {
                action: 'reauth',
                actionStatus: 'pending',
                statusCode: 401,
                usedPercent: undefined,
              },
            ],
            observedAtMs - 1_000
          )
        );
        await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
      });
      await act(async () => {
        findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
      });

      const cardText = getAccountCardText(renderer, selectionKey);
      expect(cardText).toContain('accounts.health_reauth');
      expect(cardText).not.toContain('accounts.health_available');
    }
  );

  it('invalidates only the reauthorized shared credential and ignores its late quota response', async () => {
    const first = {
      ...makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
    } as AuthFileItem;
    mocks.files = [first, second];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(first, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(second, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
    };
    const quotaResult = createDeferred<CodexQuotaData>();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockImplementation(() => quotaResult.promise);
    const renderer = await renderAccountsPage();

    let refreshPromise!: Promise<void>;
    await act(async () => {
      refreshPromise = findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(first),
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [
        { ...first, last_refresh: 3_000, modified: 3_100, status: 'ready', statusMessage: '' },
        second,
      ] as AuthFileItem[];
      return mocks.files;
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first, second],
          [
            { action: 'reauth', actionStatus: 'pending', statusCode: 401, usedPercent: undefined },
            { action: 'reauth', actionStatus: 'pending', statusCode: 401, usedPercent: undefined },
          ],
          2_000
        )
      );
      await runInspectionCodexReauth({
        account: 'first@example.com',
        fileName: first.name,
        provider: 'codex',
        authIndex: first.authIndex,
        accountId: 'space-first',
        accountSnapshot: 'first@example.com',
      });
    });
    const setterCallsAfterInvalidation = mocks.quotaState.setCodexQuota.mock.calls.length;
    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(first));
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [getQuotaCredentialStoreKey(first)]: expect.objectContaining({
        status: 'success',
        error: undefined,
        errorStatus: undefined,
        failedAtMs: 1_000,
      }),
    });
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [getQuotaCredentialStoreKey(second)]: expect.objectContaining({
        status: 'error',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
    });
    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(second));

    quotaResult.resolve({
      ...makeCodexQuotaData(),
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 25,
          resetLabel: 'later',
          resetAtMs: 30_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 604_800,
        },
      ],
    });
    await act(async () => {
      await refreshPromise;
    });
    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(setterCallsAfterInvalidation);

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(first))).not.toContain(
      'accounts.health_reauth'
    );
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(second))).toContain(
      'accounts.health_reauth'
    );
  });

  it('does not let an in-flight old-identity quota response overwrite migrated state', async () => {
    const original = {
      ...makeCodexFile('codex-old.json', 'auth-1', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...makeCodexFile('codex-new.json', 'auth-2', 'workspace@example.com'),
      account_id: 'space-a',
      status: 'error',
      statusMessage: 'token_expired',
      status_code: 401,
      error_status: 401,
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    const oldQuota = {
      status: 'success' as const,
      windows: [makeCodexQuotaWindow({ id: 'weekly', usedPercent: 10, observedAtMs: 1_000 })],
      quotaInventoryObserved: true,
      fetchedAtMs: 1_000,
      ...buildQuotaCredentialIdentity(original),
    } satisfies CodexQuotaState;
    mocks.files = [original];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(original, oldQuota);
    installCodexQuotaStoreMutationMock();
    const quotaResult = createDeferred<CodexQuotaData>();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockImplementation(() => quotaResult.promise);
    const originalSelectionKey = getAuthFileSelectionKey(original);
    const replacementSelectionKey = getAuthFileSelectionKey(replacement);
    const replacementStoreKey = getQuotaCredentialStoreKey(replacement);
    const renderer = await renderAccountsPage();

    let refreshPromise!: Promise<void>;
    await act(async () => {
      refreshPromise = findAccountCardButtonByAriaLabel(
        renderer,
        originalSelectionKey,
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        originalSelectionKey,
        'accounts.recommend_action_reauth'
      ).props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacement];
      return mocks.files;
    });

    expect(await runCodexReauthSuccessAndCaptureError()).toBeUndefined();
    await flushPromises();
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [replacementStoreKey]: expect.objectContaining({
        windows: [expect.objectContaining({ usedPercent: 10 })],
      }),
    });

    quotaResult.resolve({
      ...makeCodexQuotaData(),
      windows: [
        makeCodexQuotaWindow({
          id: 'weekly',
          usedPercent: 25,
          observedAtMs: 4_000,
        }),
      ],
    });
    await act(async () => {
      await refreshPromise;
    });

    expect(mocks.quotaState.codexQuota).not.toHaveProperty(getQuotaCredentialStoreKey(original));
    expect(mocks.quotaState.codexQuota).toMatchObject({
      [replacementStoreKey]: expect.objectContaining({
        windows: [expect.objectContaining({ usedPercent: 10 })],
      }),
    });
    expect(getAccountCardText(renderer, replacementSelectionKey)).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('keeps the health-workspace reauth baseline when credentials refresh during OAuth', async () => {
    const original = {
      ...makeCodexFile('codex-old.json', 'auth-1', 'workspace@example.com'),
      account_id: 'workspace-a',
      status: 'error',
      statusMessage: 'token_expired',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...makeCodexFile('codex-new.json', 'auth-2', 'workspace@example.com'),
      account_id: 'workspace-a',
      status: 'ready',
      statusMessage: '',
      last_refresh: 3_000,
      modified: 3_100,
    } as AuthFileItem;
    const target: CodexReauthTarget = {
      account: 'workspace@example.com',
      fileName: original.name,
      provider: 'codex',
      authIndex: original.authIndex,
      accountId: 'workspace-a',
      accountSnapshot: 'workspace@example.com',
    };
    mocks.files = [original];
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    expect(mocks.lastHealthWorkspaceProps?.onCodexReauthStart?.(target)).toBe(true);

    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [replacement];
      return mocks.files;
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });

    mocks.loadFiles.mockImplementationOnce(async () => mocks.files);
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged(target);
    });

    expect(listPendingAccountDirectReauths('http://cpa-a.local:8317:manager-key')).toEqual([]);
  });

  it('invalidates only the refreshed credential inside a shared physical file', async () => {
    const first = makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com');
    const second = makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com');
    const dormant = makeCodexFile('shared-codex.json', 'auth-dormant', 'dormant@example.com');
    mocks.files = [first, second];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(first, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(second, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(dormant, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first, second],
          [
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
          ],
          2_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'credential-refreshed',
        selectionKeys: [getAuthFileSelectionKey(first)],
      });
    });

    expect(mocks.quotaState.codexQuota).not.toHaveProperty(getQuotaCredentialStoreKey(first));
    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(second));
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(getQuotaCredentialStoreKey(dormant));
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(first))).not.toContain(
      'accounts.health_reauth'
    );
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(second))).toContain(
      'accounts.health_reauth'
    );
  });

  it('does not let a shared sibling timestamp suppress later operational evidence', async () => {
    const first = makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com');
    const second = makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com');
    const firstSelectionKey = getAuthFileSelectionKey(first);
    mocks.files = [first, second];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(firstSelectionKey)}&tab=overview`,
    };
    const makeCandidate = (
      id: number,
      file: AuthFileItem,
      observedAtMs: number,
      reason: string
    ) => ({
      id,
      actionType: 'reauth',
      status: 'pending',
      provider: 'codex',
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      reason,
      firstSeenAtMs: observedAtMs,
      lastSeenAtMs: observedAtMs,
      hitCount: 1,
      createdAtMs: observedAtMs,
      updatedAtMs: observedAtMs,
    });
    const makeCooldown = (file: AuthFileItem, observedAtMs: number) => ({
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      disabledAtMs: observedAtMs,
      recoverAtMs: observedAtMs + 10_000,
    });
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [
        makeCandidate(1, first, 1_000, 'first old evidence'),
        makeCandidate(2, second, 9_000, 'second newer evidence'),
      ],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      makeCooldown(first, 1_000),
      makeCooldown(second, 9_000),
    ]);
    const renderer = await renderAccountsPage();
    await flushPromises();

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'credential-refreshed',
        selectionKeys: [firstSelectionKey],
      });
    });
    const newFirstCandidate = makeCandidate(3, first, 5_000, 'first new evidence');
    const newFirstCooldown = makeCooldown(first, 5_000);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [newFirstCandidate, makeCandidate(2, second, 9_000, 'second newer evidence')],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      newFirstCooldown,
      makeCooldown(second, 9_000),
    ]);

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.cooldown).toEqual(
      newFirstCooldown
    );
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });
    expect(
      renderer.root.findByType(AccountDiagnosticsTab).props.detailView.strategy.actionCandidates
    ).toEqual([
      expect.objectContaining({ id: newFirstCandidate.id, reason: 'first new evidence' }),
    ]);
  });

  it('ignores in-flight operational evidence after a credential is refreshed', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=overview`,
    };
    const candidatesRequest = createDeferred<AccountActionCandidatesResponse>();
    const cooldownsRequest = createDeferred<QuotaCooldownInfo[]>();
    mocks.listAccountActionCandidates.mockReturnValue(candidatesRequest.promise);
    mocks.getActiveQuotaCooldowns.mockReturnValue(cooldownsRequest.promise);
    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'credential-refreshed',
        selectionKeys: [selectionKey],
      });
    });
    await act(async () => {
      candidatesRequest.resolve({
        pendingCount: 1,
        items: [
          {
            id: 1,
            actionType: 'reauth',
            status: 'pending',
            provider: 'codex',
            authFileName: file.name,
            authIndex: String(file.authIndex ?? ''),
            reason: 'stale in-flight evidence',
            firstSeenAtMs: 1_000,
            lastSeenAtMs: 1_000,
            hitCount: 1,
            createdAtMs: 1_000,
            updatedAtMs: 1_000,
          },
        ],
      });
      cooldownsRequest.resolve([
        {
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          disabledAtMs: 1_000,
          recoverAtMs: 11_000,
        },
      ]);
      await Promise.all([candidatesRequest.promise, cooldownsRequest.promise]);
    });
    await flushPromises();

    const detailView = renderer.root.findByType(AccountOverviewTab).props.detailView;
    expect(detailView.quota.cooldown).toBeNull();
    expect(detailView.strategy.actionCandidates).toEqual([]);
  });

  it('treats the first post-mutation operational reload as a stale baseline', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=overview`,
    };
    const candidatesRequest = createDeferred<AccountActionCandidatesResponse>();
    const cooldownsRequest = createDeferred<QuotaCooldownInfo[]>();
    mocks.listAccountActionCandidates.mockReturnValueOnce(candidatesRequest.promise);
    mocks.getActiveQuotaCooldowns.mockReturnValueOnce(cooldownsRequest.promise);
    const makeCandidate = (id: number, observedAtMs: number) => ({
      id,
      actionType: 'reauth',
      status: 'pending',
      provider: 'codex',
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      reason: `candidate-${id}`,
      firstSeenAtMs: observedAtMs,
      lastSeenAtMs: observedAtMs,
      hitCount: 1,
      createdAtMs: observedAtMs,
      updatedAtMs: observedAtMs,
    });
    const makeCooldown = (observedAtMs: number) => ({
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      disabledAtMs: observedAtMs,
      recoverAtMs: observedAtMs + 10_000,
    });
    const renderer = await renderAccountsPage();
    await flushPromises();

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'credential-refreshed',
        selectionKeys: [selectionKey],
      });
    });
    await act(async () => {
      candidatesRequest.resolve({ pendingCount: 1, items: [makeCandidate(1, 2_000)] });
      cooldownsRequest.resolve([makeCooldown(2_000)]);
      await Promise.all([candidatesRequest.promise, cooldownsRequest.promise]);
    });
    await flushPromises();

    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [makeCandidate(1, 2_000)],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([makeCooldown(2_000)]);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(renderer.root.findByType(AccountOverviewTab).props.detailView.quota.cooldown).toBeNull();
    expect(
      renderer.root.findByType(AccountOverviewTab).props.detailView.strategy.actionCandidates
    ).toEqual([]);

    const nextCandidate = makeCandidate(2, 3_000);
    const nextCooldown = makeCooldown(3_000);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [nextCandidate],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([nextCooldown]);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    expect(renderer.root.findByType(AccountOverviewTab).props.detailView.quota.cooldown).toEqual(
      nextCooldown
    );
    expect(
      renderer.root.findByType(AccountOverviewTab).props.detailView.strategy.actionCandidates
    ).toEqual([expect.objectContaining({ id: nextCandidate.id })]);
  });

  it('does not let another credential future-date a pending operational baseline', async () => {
    const first = makeCodexFile('first.json', 'auth-1', 'first@example.com');
    const second = makeCodexFile('second.json', 'auth-2', 'second@example.com');
    const firstSelectionKey = getAuthFileSelectionKey(first);
    mocks.files = [first, second];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(firstSelectionKey)}&tab=overview`,
    };
    const candidatesRequest = createDeferred<AccountActionCandidatesResponse>();
    const cooldownsRequest = createDeferred<QuotaCooldownInfo[]>();
    mocks.listAccountActionCandidates.mockReturnValueOnce(candidatesRequest.promise);
    mocks.getActiveQuotaCooldowns.mockReturnValueOnce(cooldownsRequest.promise);
    const makeCandidate = (id: number, file: AuthFileItem, observedAtMs: number) => ({
      id,
      actionType: 'reauth',
      status: 'pending',
      provider: 'codex',
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      reason: `candidate-${id}`,
      firstSeenAtMs: observedAtMs,
      lastSeenAtMs: observedAtMs,
      hitCount: 1,
      createdAtMs: observedAtMs,
      updatedAtMs: observedAtMs,
    });
    const makeCooldown = (file: AuthFileItem, observedAtMs: number) => ({
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      disabledAtMs: observedAtMs,
      recoverAtMs: observedAtMs + 10_000,
    });
    const renderer = await renderAccountsPage();
    await flushPromises();

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'credential-refreshed',
        selectionKeys: [firstSelectionKey],
      });
    });
    await act(async () => {
      candidatesRequest.resolve({
        pendingCount: 2,
        items: [makeCandidate(1, first, 2_000), makeCandidate(2, second, 9_000)],
      });
      cooldownsRequest.resolve([makeCooldown(first, 2_000), makeCooldown(second, 9_000)]);
      await Promise.all([candidatesRequest.promise, cooldownsRequest.promise]);
    });
    await flushPromises();

    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [makeCandidate(1, first, 2_000), makeCandidate(2, second, 9_000)],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      makeCooldown(first, 2_000),
      makeCooldown(second, 9_000),
    ]);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(renderer.root.findByType(AccountOverviewTab).props.detailView.quota.cooldown).toBeNull();

    const nextCandidate = makeCandidate(3, first, 3_000);
    const nextCooldown = makeCooldown(first, 3_000);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [nextCandidate, makeCandidate(2, second, 9_000)],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([nextCooldown, makeCooldown(second, 9_000)]);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    const detailView = renderer.root.findByType(AccountOverviewTab).props.detailView;
    expect(detailView.quota.cooldown).toEqual(nextCooldown);
    expect(detailView.strategy.actionCandidates).toEqual([
      expect.objectContaining({ id: nextCandidate.id }),
    ]);
  });

  it('keeps status-change inspection boundaries scoped to each selected credential', async () => {
    const first = makeCodexFile('first.json', 'auth-1', 'first@example.com');
    const second = makeCodexFile('second.json', 'auth-2', 'second@example.com');
    const firstSelectionKey = getAuthFileSelectionKey(first);
    const secondSelectionKey = getAuthFileSelectionKey(second);
    mocks.files = [first, second];
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first, second],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
              createdAtMs: 1_000,
            },
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
              createdAtMs: 9_000,
            },
          ],
          9_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'status-changed',
        selectionKeys: [firstSelectionKey, secondSelectionKey],
      });
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first, second],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
              createdAtMs: 5_000,
            },
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
              createdAtMs: 9_000,
            },
          ],
          10_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    expect(getAccountCardText(renderer, firstSelectionKey)).toContain('accounts.health_reauth');
    expect(getAccountCardText(renderer, secondSelectionKey)).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('supersedes only old status evidence while preserving shared credential quota state', async () => {
    const first = {
      ...makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      statusMessage: 'token_expired',
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
      statusMessage: 'token_expired',
    } as AuthFileItem;
    mocks.files = [first, second];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(first, {
        status: 'success',
        windows: [
          {
            id: 'weekly',
            label: 'Weekly',
            usedPercent: 30,
            resetLabel: 'later',
            observedAtMs: 1_500,
          },
        ],
        quotaInventoryObserved: true,
        fetchedAtMs: 1_500,
      }),
      ...buildCredentialScopedQuotaRecord(second, {
        status: 'success',
        windows: [
          {
            id: 'weekly',
            label: 'Weekly',
            usedPercent: 30,
            resetLabel: 'later',
            observedAtMs: 1_500,
          },
        ],
        quotaInventoryObserved: true,
        fetchedAtMs: 1_500,
      }),
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first, second],
          [
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
          ],
          2_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(first))).toContain(
      'accounts.health_reauth'
    );

    const quotaSetterCalls = mocks.quotaState.setCodexQuota.mock.calls.length;
    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'status-changed',
        selectionKeys: [getAuthFileSelectionKey(first)],
      });
    });

    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(quotaSetterCalls);
    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(first));
    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(second));
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(first))).toContain(
      'accounts.health_available'
    );
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(first))).not.toContain(
      'token_expired'
    );
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(second))).toContain(
      'accounts.health_reauth'
    );
  });

  it('allows the same raw authentication error to reappear after a clear state is observed', async () => {
    const file = {
      ...makeCodexFile('raw-status-cycle.json', 'auth-cycle', 'cycle@example.com'),
      statusMessage: 'token_expired',
    } as AuthFileItem;
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.files = [file];
    const renderer = await renderAccountsPage();
    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_reauth');

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'status-changed',
        selectionKeys: [selectionKey],
      });
    });
    expect(getAccountCardText(renderer, selectionKey)).not.toContain('accounts.health_reauth');

    mocks.files = [{ ...file, statusMessage: '' }];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    mocks.files = [{ ...file, statusMessage: 'token_expired' }];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_reauth');
  });

  it('invalidates every identity in a replaced file and ignores its late quota response', async () => {
    const first = makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com');
    const second = makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com');
    const other = makeCodexFile('other-codex.json', 'auth-3', 'other@example.com');
    const staleServerEvidenceAtMs = Date.now() + 5 * 60_000;
    mocks.files = [first, second, other];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(first, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(second, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(other, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
    };
    const quotaResult = createDeferred<CodexQuotaData>();
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockImplementation(() => quotaResult.promise);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first, second, other],
          [
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
            { action: 'reauth', actionStatus: 'pending', statusCode: 401 },
          ],
          staleServerEvidenceAtMs
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    let refreshPromise!: Promise<void>;
    await act(async () => {
      refreshPromise = findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(first),
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
    });
    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'source-files-changed',
        fileNames: [' shared-codex.json ', 'shared-codex.json'],
      });
    });

    const setterCallsAfterInvalidation = mocks.quotaState.setCodexQuota.mock.calls.length;
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(getQuotaCredentialStoreKey(first));
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(getQuotaCredentialStoreKey(second));
    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(other));

    quotaResult.resolve({
      ...makeCodexQuotaData(),
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 25,
          resetLabel: 'later',
          resetAtMs: 30_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 604_800,
        },
      ],
    });
    await act(async () => refreshPromise);

    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(setterCallsAfterInvalidation);
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(first))).not.toContain(
      'accounts.health_reauth'
    );
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(second))).not.toContain(
      'accounts.health_reauth'
    );
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(other))).toContain(
      'accounts.health_reauth'
    );
  });

  it.each([
    [
      'physical replacement',
      { kind: 'source-files-changed', fileNames: ['fallback.json'] } as AuthFilesCredentialMutation,
    ],
    [
      'credential refresh',
      {
        kind: 'credential-refreshed',
        selectionKeys: ['fallback.json\u0000auth-fallback'],
      } as AuthFilesCredentialMutation,
    ],
  ])('invalidates filename-only inspection evidence after %s', async (_label, mutation) => {
    const file = makeCodexFile('fallback.json', 'auth-fallback', 'fallback@example.com');
    mocks.files = [file];
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              authIndex: undefined,
              accountSnapshot: undefined,
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          2_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).toContain(
      'accounts.health_reauth'
    );

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.(mutation);
    });

    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('invalidates future-dated Header evidence when a physical file is replaced', async () => {
    const file = makeCodexFile('header-replaced.json', 'auth-header', 'header@example.com');
    const staleHeaderAtMs = Date.now() + 5 * 60_000;
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: staleHeaderAtMs,
      from_ms: staleHeaderAtMs - 1_000,
      to_ms: staleHeaderAtMs,
      items: [
        {
          event_hash: 'future-stale-header',
          timestamp_ms: staleHeaderAtMs,
          auth_file_snapshot: file.name,
          auth_index: String(file.authIndex ?? ''),
          account_snapshot: String(file.account ?? ''),
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 30,
          header_quota_recover_at_ms: staleHeaderAtMs + 5 * 60 * 60_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    expect(treeText(renderer)).toContain('accounts.quota_source_observed_header');

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'source-files-changed',
        fileNames: [file.name],
      });
    });

    expect(treeText(renderer)).not.toContain('accounts.quota_source_observed_header');
    expect(treeText(renderer)).toContain('accounts.quota_source_none');
  });

  it('captures the first Header response as a stale baseline when mutation happens before initial load', async () => {
    const file = makeCodexFile('pending-header.json', 'auth-header', 'header@example.com');
    const futureSibling = makeCodexFile('future-header.json', 'auth-future', 'future@example.com');
    mocks.files = [file, futureSibling];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const makeHeaderResponse = (
      timestampMs: number,
      eventHash: string,
      includeFutureSibling = false
    ) => ({
      generated_at_ms: timestampMs,
      from_ms: Math.max(0, timestampMs - 1_000),
      to_ms: timestampMs,
      items: [
        {
          event_hash: eventHash,
          timestamp_ms: timestampMs,
          auth_file_snapshot: file.name,
          auth_index: String(file.authIndex ?? ''),
          account_snapshot: String(file.account ?? ''),
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 30,
          header_quota_recover_at_ms: timestampMs + 5 * 60 * 60_000,
        },
        ...(includeFutureSibling
          ? [
              {
                event_hash: 'future-sibling-header',
                timestamp_ms: 9_000,
                auth_file_snapshot: futureSibling.name,
                auth_index: String(futureSibling.authIndex ?? ''),
                account_snapshot: String(futureSibling.account ?? ''),
                auth_provider_snapshot: 'codex',
                header_quota_used_percent: 40,
                header_quota_recover_at_ms: 19_000,
              },
            ]
          : []),
      ],
    });
    const initialHeaders = createDeferred<ReturnType<typeof makeHeaderResponse>>();
    mocks.getHeaderSnapshots
      .mockReturnValueOnce(initialHeaders.promise)
      .mockResolvedValueOnce(makeHeaderResponse(2_000, 'stale-header', true))
      .mockResolvedValue(makeHeaderResponse(3_000, 'new-header'));

    const renderer = await renderAccountsPage();
    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'source-files-changed',
        fileNames: [file.name],
      });
    });
    await act(async () => {
      initialHeaders.resolve(makeHeaderResponse(2_000, 'ignored-in-flight-header'));
      await initialHeaders.promise;
    });
    await flushPromises();

    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    expect(treeText(renderer)).not.toContain('accounts.quota_source_observed_header');
    expect(treeText(renderer)).toContain('accounts.quota_source_none');

    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();
    expect(treeText(renderer)).toContain('accounts.quota_source_observed_header');
  });

  it('captures the first inspection snapshot as a stale baseline when mutation happens before initial load', async () => {
    const file = makeCodexFile('pending-inspection.json', 'auth-pending', 'pending@example.com');
    const futureSibling = makeCodexFile(
      'future-inspection.json',
      'auth-future',
      'future@example.com'
    );
    mocks.files = [file, futureSibling];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const oldRun: CodexInspectionRun = {
      id: 20,
      triggerType: 'manual',
      status: 'completed',
      startedAtMs: 1_000,
      finishedAtMs: 2_000,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 0,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 0,
      enableCount: 0,
      reauthCount: 1,
      keepCount: 0,
      createdAtMs: 1_000,
      updatedAtMs: 2_000,
    };
    const newRun: CodexInspectionRun = {
      ...oldRun,
      id: 21,
      startedAtMs: 3_000,
      finishedAtMs: 4_000,
      reauthCount: 0,
      keepCount: 1,
      createdAtMs: 3_000,
      updatedAtMs: 4_000,
    };
    const buildDetail = (
      run: CodexInspectionRun,
      overrides: Partial<CodexInspectionResult>,
      includeFutureSibling = false
    ) => ({
      run,
      results: [
        {
          id: run.id,
          runId: run.id,
          accountKey: getAuthFileSelectionKey(file),
          fileName: file.name,
          displayAccount: String(file.account ?? file.name),
          accountSnapshot: String(file.account ?? ''),
          authIndex: String(file.authIndex ?? ''),
          provider: 'codex',
          disabled: false,
          action: 'keep',
          actionReason: '',
          actionStatus: 'none',
          statusCode: 200,
          usedPercent: 30,
          isQuota: false,
          createdAtMs: run.finishedAtMs ?? run.updatedAtMs,
          ...overrides,
        },
        ...(includeFutureSibling
          ? [
              {
                id: run.id + 100,
                runId: run.id,
                accountKey: getAuthFileSelectionKey(futureSibling),
                fileName: futureSibling.name,
                displayAccount: String(futureSibling.account ?? futureSibling.name),
                accountSnapshot: String(futureSibling.account ?? ''),
                authIndex: String(futureSibling.authIndex ?? ''),
                provider: 'codex',
                disabled: false,
                action: 'reauth',
                actionReason: 'future sibling',
                actionStatus: 'pending',
                statusCode: 401,
                isQuota: false,
                createdAtMs: 9_000,
              },
            ]
          : []),
      ],
    });
    const initialRuns = createDeferred<{ items: CodexInspectionRun[] }>();
    mocks.listCodexInspectionRuns
      .mockReturnValueOnce(initialRuns.promise)
      .mockResolvedValueOnce({ items: [oldRun] })
      .mockResolvedValue({ items: [newRun, oldRun] });
    mocks.getCodexInspectionRun
      .mockResolvedValueOnce(
        buildDetail(
          oldRun,
          {
            action: 'reauth',
            actionStatus: 'pending',
            statusCode: 401,
            usedPercent: undefined,
          },
          true
        )
      )
      .mockResolvedValue(buildDetail(newRun, {}));

    const renderer = await renderAccountsPage();
    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'source-files-changed',
        fileNames: [file.name],
      });
    });
    await act(async () => {
      initialRuns.resolve({ items: [oldRun] });
      await initialRuns.promise;
    });
    await flushPromises();

    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).not.toContain(
      'accounts.health_reauth'
    );

    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).toContain(
      'accounts.health_available'
    );
  });

  it('accepts newer inspection quota evidence when the browser clock is ahead of the server', async () => {
    const browserNow = Date.now();
    const oldInspectionAtMs = browserNow - 10_000;
    const newInspectionAtMs = browserNow - 5_000;
    const file = makeCodexFile('clock-skew.json', 'auth-clock', 'clock@example.com');
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const oldRun: CodexInspectionRun = {
      id: 1,
      triggerType: 'manual',
      status: 'completed',
      startedAtMs: oldInspectionAtMs - 1_000,
      finishedAtMs: oldInspectionAtMs,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 0,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 0,
      enableCount: 0,
      reauthCount: 1,
      keepCount: 0,
      createdAtMs: oldInspectionAtMs - 1_000,
      updatedAtMs: oldInspectionAtMs,
    };
    const newRun: CodexInspectionRun = {
      ...oldRun,
      id: 2,
      startedAtMs: newInspectionAtMs - 1_000,
      finishedAtMs: newInspectionAtMs,
      reauthCount: 0,
      keepCount: 1,
      createdAtMs: newInspectionAtMs - 1_000,
      updatedAtMs: newInspectionAtMs,
    };
    const buildResult = (
      run: CodexInspectionRun,
      overrides: Partial<CodexInspectionResult>
    ): CodexInspectionResult => ({
      id: run.id,
      runId: run.id,
      accountKey: getAuthFileSelectionKey(file),
      fileName: file.name,
      displayAccount: String(file.account ?? file.name),
      accountSnapshot: String(file.account ?? ''),
      authIndex: String(file.authIndex ?? ''),
      provider: 'codex',
      disabled: false,
      action: 'keep',
      actionReason: '',
      actionStatus: 'none',
      statusCode: 200,
      usedPercent: 30,
      isQuota: false,
      createdAtMs: run.finishedAtMs ?? run.updatedAtMs,
      ...overrides,
    });
    mocks.listCodexInspectionRuns
      .mockResolvedValueOnce({ items: [oldRun] })
      .mockResolvedValue({ items: [newRun, oldRun] });
    mocks.getCodexInspectionRun
      .mockResolvedValueOnce({
        run: oldRun,
        results: [
          buildResult(oldRun, {
            action: 'reauth',
            actionStatus: 'pending',
            statusCode: 401,
            usedPercent: undefined,
          }),
        ],
      })
      .mockResolvedValue({ run: newRun, results: [buildResult(newRun, {})] });

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).toContain(
      'accounts.health_reauth'
    );

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'source-files-changed',
        fileNames: [file.name],
      });
    });
    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();

    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(2);
    expect(mocks.getCodexInspectionRun).toHaveBeenCalledTimes(2);
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).toContain(
      'accounts.health_available'
    );
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows).toEqual(
      expect.arrayContaining([expect.objectContaining({ usedPercent: 30 })])
    );
  });

  it('does not reattach filename-only inspection evidence after reauth or capability rechecks', async () => {
    const original = {
      ...makeCodexFile('rotated-codex.json', 'auth-before-reauth', 'before@example.com'),
      account_id: 'space-before',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const replacement = {
      ...makeCodexFile(original.name, 'auth-after-reauth', 'after@example.com'),
      account_id: 'space-after',
    } as AuthFileItem;
    mocks.files = [original];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(original, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(replacement, {
        status: 'error',
        windows: [],
        error: 'HTTP 401',
        errorStatus: 401,
        failedAtMs: 1_000,
      }),
    };
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [
        {
          ...original,
          last_refresh: 3_000,
          modified: 3_100,
          status: 'ready',
          statusMessage: '',
        },
      ] as AuthFileItem[];
      return mocks.files;
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [original],
          [
            {
              authIndex: undefined,
              accountSnapshot: undefined,
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          2_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(original))).toContain(
      'accounts.health_reauth'
    );

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await runInspectionCodexReauth({
        account: 'before@example.com',
        fileName: original.name,
        provider: 'codex',
        authIndex: original.authIndex,
        accountId: 'space-before',
        accountSnapshot: 'before@example.com',
      });
    });

    expect(mocks.quotaState.codexQuota).toHaveProperty(getQuotaCredentialStoreKey(original));
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(getQuotaCredentialStoreKey(replacement));
    mocks.files = [replacement];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    const cardText = getAccountCardText(renderer, getAuthFileSelectionKey(replacement));
    expect(cardText).not.toContain('accounts.health_reauth');

    mocks.panelFeatureAvailability = {
      ...mocks.panelFeatureAvailability,
      checking: true,
    };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    mocks.panelFeatureAvailability = {
      ...mocks.panelFeatureAvailability,
      checking: false,
      requestMonitoringAvailable: true,
    };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    expect(getAccountCardText(renderer, getAuthFileSelectionKey(replacement))).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('keeps credential replacement boundaries after the Accounts page remounts', async () => {
    const file = makeCodexFile('remount-boundary.json', 'auth-remount', 'remount@example.com');
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const staleRun: CodexInspectionRun = {
      id: 22,
      triggerType: 'manual',
      status: 'completed',
      startedAtMs: 1_000,
      finishedAtMs: 2_000,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 0,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 0,
      enableCount: 0,
      reauthCount: 1,
      keepCount: 0,
      createdAtMs: 1_000,
      updatedAtMs: 2_000,
    };
    const staleDetail = {
      run: staleRun,
      results: [
        {
          id: 22,
          runId: staleRun.id,
          accountKey: getAuthFileSelectionKey(file),
          fileName: file.name,
          displayAccount: String(file.account ?? file.name),
          accountSnapshot: String(file.account ?? ''),
          authIndex: String(file.authIndex ?? ''),
          provider: 'codex',
          disabled: false,
          action: 'reauth',
          actionReason: 'expired',
          actionStatus: 'pending',
          statusCode: 401,
          usedPercent: undefined,
          isQuota: false,
          createdAtMs: 2_000,
        },
      ],
    };
    const firstRenderer = await renderAccountsPage();
    await act(async () => {
      findHostButtonByText(firstRenderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          2_000
        )
      );
    });
    await act(async () => {
      findHostButtonByText(firstRenderer, 'accounts.tab_accounts').props.onClick();
    });
    expect(getAccountCardText(firstRenderer, getAuthFileSelectionKey(file))).toContain(
      'accounts.health_reauth'
    );

    act(() => {
      mocks.lastAuthFilesDataOptions?.onCredentialMutation?.({
        kind: 'source-files-changed',
        fileNames: [file.name],
      });
    });
    expect(getAccountCardText(firstRenderer, getAuthFileSelectionKey(file))).not.toContain(
      'accounts.health_reauth'
    );
    mocks.listCodexInspectionRuns.mockResolvedValue({ items: [staleRun] });
    mocks.getCodexInspectionRun.mockResolvedValue(staleDetail);
    await act(async () => {
      firstRenderer.unmount();
    });
    mountedAccountsRenderers.delete(firstRenderer);

    const secondRenderer = await renderAccountsPage();
    await flushPromises();
    expect(getAccountCardText(secondRenderer, getAuthFileSelectionKey(file))).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('does not reattach filename-only inspection evidence when a shared file becomes singular after reauth', async () => {
    const first = {
      ...makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
    } as AuthFileItem;
    mocks.files = [first, second];
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [
        { ...first, last_refresh: 3_000, modified: 3_100, status: 'ready', statusMessage: '' },
        second,
      ] as AuthFileItem[];
      return mocks.files;
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [first],
          [
            {
              authIndex: undefined,
              accountSnapshot: undefined,
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          2_000
        )
      );
      await runInspectionCodexReauth({
        account: 'first@example.com',
        fileName: first.name,
        provider: 'codex',
        authIndex: first.authIndex,
        accountId: 'space-first',
        accountSnapshot: 'first@example.com',
      });
    });

    const replacement = makeCodexFile(first.name, 'auth-after-reauth', 'replacement@example.com');
    mocks.files = [replacement];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    expect(getAccountCardText(renderer, getAuthFileSelectionKey(replacement))).not.toContain(
      'accounts.health_reauth'
    );
  });

  it('preserves exact sibling evidence when a shared file becomes singular after reauth', async () => {
    const first = {
      ...makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      account_id: 'space-first',
      last_refresh: 1_000,
      modified: 1_100,
    } as AuthFileItem;
    const second = {
      ...makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
      account_id: 'space-second',
    } as AuthFileItem;
    const fallbackAtMs = 2_000;
    const inspectionAtMs = 3_000;
    const exactOperationalAtMs = 4_000;
    const fallbackCandidate = {
      id: 1,
      actionType: 'review',
      status: 'pending',
      provider: 'codex',
      authFileName: first.name,
      reason: 'stale filename fallback',
      firstSeenAtMs: fallbackAtMs,
      lastSeenAtMs: fallbackAtMs,
      hitCount: 1,
      createdAtMs: fallbackAtMs,
      updatedAtMs: fallbackAtMs,
    };
    const exactCandidate = {
      id: 2,
      actionType: 'review',
      status: 'pending',
      provider: 'codex',
      authFileName: second.name,
      authIndex: String(second.authIndex ?? ''),
      reason: 'exact sibling evidence',
      firstSeenAtMs: exactOperationalAtMs,
      lastSeenAtMs: exactOperationalAtMs,
      hitCount: 1,
      createdAtMs: exactOperationalAtMs,
      updatedAtMs: exactOperationalAtMs,
    };
    const fallbackCooldown = {
      authFileName: first.name,
      disabledAtMs: fallbackAtMs,
      recoverAtMs: exactOperationalAtMs + 10_000,
    };
    const exactCooldown = {
      authFileName: second.name,
      authIndex: String(second.authIndex ?? ''),
      disabledAtMs: exactOperationalAtMs,
      recoverAtMs: exactOperationalAtMs + 20_000,
    };
    mocks.files = [first, second];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [fallbackCandidate, exactCandidate],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([fallbackCooldown, exactCooldown]);
    const renderer = await renderAccountsPage();
    await flushPromises();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    mocks.loadFiles.mockImplementationOnce(async () => {
      mocks.files = [
        second,
        { ...first, last_refresh: 5_000, modified: 5_100, status: 'ready', statusMessage: '' },
      ] as AuthFileItem[];
      return mocks.files;
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [second, first],
          [
            {
              action: 'keep',
              statusCode: 200,
              usedPercent: 30,
              createdAtMs: inspectionAtMs,
            },
            {
              runtimeId: undefined,
              authIndex: undefined,
              accountSnapshot: undefined,
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
              createdAtMs: fallbackAtMs,
            },
          ],
          inspectionAtMs
        )
      );
      await runInspectionCodexReauth({
        account: 'first@example.com',
        fileName: first.name,
        provider: 'codex',
        authIndex: first.authIndex,
        accountId: 'space-first',
        accountSnapshot: 'first@example.com',
      });
    });

    mocks.files = [second];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    expect(getAccountCardText(renderer, getAuthFileSelectionKey(second))).not.toContain(
      'accounts.health_reauth'
    );
    await act(async () => {
      findDetailButtonByName(renderer, second.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.cooldown).toEqual(
      exactCooldown
    );
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });
    const detailView = renderer.root.findByType(AccountDiagnosticsTab).props.detailView;
    expect(detailView.strategy.inspectionFields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'action', value: 'accounts.action_keep' }),
        expect.objectContaining({ key: 'createdAtMs', value: inspectionAtMs }),
      ])
    );
    expect(detailView.strategy.actionCandidates).toEqual([
      expect.objectContaining({ id: exactCandidate.id, reason: exactCandidate.reason }),
    ]);

    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [fallbackCandidate],
    });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([fallbackCooldown]);
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await flushPromises();

    expect(
      renderer.root.findByType(AccountDiagnosticsTab).props.detailView.strategy.actionCandidates
    ).toEqual([]);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.cooldown).toBeNull();
  });

  it('removes Manager-only operational filters after switching to CPA control mode', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    const renderer = await renderAccountsPage();
    const findOperationalSelect = () => {
      const select = renderer.root
        .findAllByType(Select)
        .find((node) => node.props.ariaLabel === 'accounts.operational_filter');
      if (!select) throw new Error('Accounts operational filter not found');
      return select;
    };

    expect(findOperationalSelect().props.options).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: 'cooldown' }),
        expect.objectContaining({ value: 'automation' }),
      ])
    );

    act(() => {
      findOperationalSelect().props.onChange('cooldown');
    });
    expect(findOperationalSelect().props.value).toBe('cooldown');

    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: '',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    act(() => {
      renderer.update(<AccountsPage />);
    });

    const cpaModeSelect = findOperationalSelect();
    expect(cpaModeSelect.props.value).toBe('all');
    expect(cpaModeSelect.props.options).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: 'cooldown' }),
        expect.objectContaining({ value: 'automation' }),
      ])
    );
  });

  it('uses unique table row keys for shared auth accounts', async () => {
    mocks.files = [
      makeCodexFile('shared-codex.json', 'auth-1', 'first@example.com'),
      makeCodexFile('shared-codex.json', 'auth-2', 'second@example.com'),
    ];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await renderAccountsPage();
      const duplicateKeyWarning = errorSpy.mock.calls.some((call) =>
        call.some(
          (item) =>
            typeof item === 'string' && item.includes('Encountered two children with the same key')
        )
      );
      expect(duplicateKeyWarning).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('sorts account cards from the toolbar sort control', async () => {
    mocks.files = [
      {
        ...makeCodexFile('low.json', 'auth-low', 'low@example.com'),
        priority: -1,
        createdAtMs: 1000,
        recent_requests: [{ success: 1, failed: 0 }],
      },
      {
        ...makeCodexFile('middle.json', 'auth-middle', 'middle@example.com'),
        priority: 2,
        createdAtMs: 3000,
        recent_requests: [{ success: 3, failed: 2 }],
      },
      {
        ...makeCodexFile('high.json', 'auth-high', 'high@example.com'),
        priority: 10,
        createdAtMs: 4000,
        recent_requests: [{ success: 2, failed: 1 }],
      },
    ];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(mocks.files[0], {
        status: 'success',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 10, resetLabel: '2026-01-10' }],
      }),
      ...buildCredentialScopedQuotaRecord(mocks.files[1], {
        status: 'success',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 40, resetLabel: '2026-01-02' }],
      }),
      ...buildCredentialScopedQuotaRecord(mocks.files[2], {
        status: 'success',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 70, resetLabel: '2026-01-05' }],
      }),
    };

    const renderer = await renderAccountsPage();

    expect(getAccountListItemTexts(renderer)[0]).toContain('middle.json');

    await act(async () => {
      findHostButtonByAriaLabel(
        renderer,
        'accounts.sort_label: accounts.col_recent'
      ).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.col_priority').props.onClick();
    });

    expect(getAccountListItemTexts(renderer)[0]).toContain('high.json');

    await act(async () => {
      findHostButtonByAriaLabel(
        renderer,
        'accounts.sort_label: accounts.col_priority'
      ).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.col_recent').props.onClick();
    });

    expect(getAccountListItemTexts(renderer)[0]).toContain('middle.json');

    await act(async () => {
      findHostButtonByAriaLabel(
        renderer,
        'accounts.sort_label: accounts.col_recent'
      ).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.col_quota').props.onClick();
    });

    expect(getAccountListItemTexts(renderer)[0]).toContain('low.json');

    await act(async () => {
      findHostButtonByAriaLabel(
        renderer,
        'accounts.sort_label: accounts.col_quota'
      ).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.col_created').props.onClick();
    });

    expect(getAccountListItemTexts(renderer)[0]).toContain('high.json');
  });

  it('sorts Codex account cards by paid subscription remaining time', async () => {
    const now = Date.now();
    mocks.files = [
      makeCodexFile('later.json', 'auth-later', 'later@example.com'),
      makeCodexFile('sooner.json', 'auth-sooner', 'sooner@example.com'),
      makeCodexFile('unknown.json', 'auth-unknown', 'unknown@example.com'),
    ];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(mocks.files[0], {
        status: 'success',
        planType: 'plus',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 10, resetLabel: '2026-01-10' }],
        subscriptionActiveUntil: now + 20 * 86_400_000,
      }),
      ...buildCredentialScopedQuotaRecord(mocks.files[1], {
        status: 'success',
        planType: 'plus',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 10, resetLabel: '2026-01-10' }],
        subscriptionActiveUntil: now + 3 * 86_400_000,
      }),
      ...buildCredentialScopedQuotaRecord(mocks.files[2], {
        status: 'success',
        planType: 'plus',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 10, resetLabel: '2026-01-10' }],
      }),
    };

    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByAriaLabel(
        renderer,
        'accounts.sort_label: accounts.col_recent'
      ).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.sort_remaining').props.onClick();
    });

    const names = getAccountListItemTexts(renderer);
    expect(names[0]).toContain('sooner.json');
    expect(names[1]).toContain('later.json');
    expect(names[2]).toContain('unknown.json');
  });

  it('keeps card remaining days homologous with sort=remaining when display quota is idle', async () => {
    const now = Date.now();
    const soonerDays = 3;
    const splitDays = 5;
    const laterDays = 20;
    const soonerFile = {
      ...makeCodexFile('sooner.json', 'auth-sooner', 'sooner@example.com'),
      planType: 'plus',
    } as AuthFileItem;
    const splitFile = {
      ...makeCodexFile('split.json', 'auth-split', 'split@example.com'),
      planType: 'plus',
      last_refresh: 2_000,
    } as AuthFileItem;
    const laterFile = {
      ...makeCodexFile('later.json', 'auth-later', 'later@example.com'),
      planType: 'plus',
    } as AuthFileItem;
    mocks.files = [laterFile, splitFile, soonerFile];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(laterFile, {
        status: 'success',
        planType: 'plus',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 10, resetLabel: '2026-01-10' }],
        subscriptionActiveUntil: now + laterDays * 86_400_000,
      }),
      ...buildCredentialScopedQuotaRecord(splitFile, {
        status: 'success',
        planType: 'plus',
        windows: [],
        subscriptionActiveUntil: now + splitDays * 86_400_000,
        errorStatus: 401,
        fetchedAtMs: 1_000,
      }),
      ...buildCredentialScopedQuotaRecord(soonerFile, {
        status: 'success',
        planType: 'plus',
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 10, resetLabel: '2026-01-10' }],
        subscriptionActiveUntil: now + soonerDays * 86_400_000,
      }),
    };
    const emptyBoundary = (): AccountCredentialEvidenceBoundary => ({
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
    });
    const scopeKey = createCredentialInspectionSnapshotScopeKey(
      createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey),
      mocks.panelFeatureAvailability.managerServiceBase ?? '',
      mocks.managementKey
    );
    saveAccountCredentialEvidenceBoundaryState(scopeKey, {
      evidence: new Map([
        [
          getAuthFileSelectionKey(splitFile),
          {
            ...emptyBoundary(),
            localAtMs: 2_000,
          },
        ],
      ]),
      status: new Map(),
    });

    const renderer = await renderAccountsPage();
    const soonerText = getAccountCardText(renderer, getAuthFileSelectionKey(soonerFile));
    const splitText = getAccountCardText(renderer, getAuthFileSelectionKey(splitFile));
    const laterText = getAccountCardText(renderer, getAuthFileSelectionKey(laterFile));

    await act(async () => {
      findHostButtonByAriaLabel(
        renderer,
        'accounts.sort_label: accounts.col_recent'
      ).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.sort_remaining').props.onClick();
    });

    const names = getAccountListItemTexts(renderer);
    const remainingOnCard = (text: string): number | null => {
      const match = text.match(/accounts\.list_plan_remaining_days:(\d+)/);
      return match ? Number(match[1]) : null;
    };
    const visibleDays = [
      { name: 'sooner.json', days: remainingOnCard(soonerText) },
      { name: 'split.json', days: remainingOnCard(splitText) },
      { name: 'later.json', days: remainingOnCard(laterText) },
    ];
    const expectedOrder = [...visibleDays]
      .sort((left, right) => {
        if (left.days === null && right.days === null) return 0;
        if (left.days === null) return 1;
        if (right.days === null) return -1;
        return left.days - right.days;
      })
      .map((item) => item.name);

    expect(remainingOnCard(soonerText)).toBe(soonerDays);
    expect(remainingOnCard(laterText)).toBe(laterDays);
    expect(names[0]).toContain(expectedOrder[0]);
    expect(names[1]).toContain(expectedOrder[1]);
    expect(names[2]).toContain(expectedOrder[2]);
  });

  it('renders xAI monthly billing and pay-as-you-go fallback on account cards', async () => {
    mocks.files = [
      {
        name: 'xai.json',
        type: 'xai',
        provider: 'xai',
        authIndex: 'xai-1',
        account: 'xai@example.com',
        priority: 0,
        disabled: false,
        planType: 'SuperGrok',
      } as AuthFileItem,
    ];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(mocks.files[0], {
      status: 'success',
      billing: {
        monthlyLimitCents: 10_000,
        usedCents: 12_500,
        includedUsedCents: 10_000,
        onDemandCapCents: 5_000,
        onDemandUsedCents: 2_500,
        onDemandUsedPercent: 50,
        billingPeriodEnd: '2026-07-31T00:00:00Z',
        usedPercent: 100,
      },
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(mocks.files[0]);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');
    const text = readText(card);

    expect(text).not.toContain('accounts.quota_details_only');
    expect(text).not.toContain('accounts.quota_source_none');
    expect(text).toContain('xai_quota.monthly_credits');
    expect(text).toContain('xai_quota.pay_as_you_go_label');
    expect(quotaRegion.props['aria-label']).toContain('xai_quota.monthly_credits');
    expect(quotaRegion.props['aria-label']).toContain('xai_quota.pay_as_you_go_label');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });

    const otherQuotaGroup = renderer.root.findByProps({ 'data-quota-window-group': 'other' });
    expect(readText(otherQuotaGroup)).toContain('xai_quota.monthly_credits');
    expect(readText(otherQuotaGroup)).toContain('xai_quota.pay_as_you_go_label');
    expect(renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' })).toHaveLength(0);
  });

  it('uses each xAI fallback window remaining percent for its quota bar color', async () => {
    const file = {
      name: 'xai-divergent-fallback.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-divergent-fallback-1',
      account: 'xai-divergent@example.com',
      priority: 0,
      disabled: false,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      billing: {
        monthlyLimitCents: 10_000,
        usedCents: 9_000,
        includedUsedCents: 9_000,
        onDemandCapCents: 5_000,
        onDemandUsedCents: 500,
        onDemandUsedPercent: 10,
        billingPeriodEnd: '2026-07-31T00:00:00Z',
        usedPercent: 90,
      },
    });

    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));

    expect(findQuotaBarByWindow(card, 'billing').props.className).toContain('quotaBarWarn');
    expect(findQuotaBarByWindow(card, 'pay-as-you-go').props.className).toContain('quotaBarGood');
  });

  it('keeps retained xAI fallback windows visible with error-tone bars after refresh failure', async () => {
    const file = {
      name: 'xai-retained-error.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-retained-error-1',
      account: 'xai-retained-error@example.com',
      priority: 0,
      disabled: false,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      error: 'refresh failed',
      errorStatus: 500,
      failedAtMs: Date.now(),
      billing: {
        monthlyLimitCents: 10_000,
        usedCents: 2_000,
        includedUsedCents: 2_000,
        onDemandCapCents: 5_000,
        onDemandUsedCents: 500,
        onDemandUsedPercent: 10,
        billingPeriodEnd: '2026-07-31T00:00:00Z',
        usedPercent: 20,
      },
    });

    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));

    expect(readText(card)).toContain('xai_quota.monthly_credits');
    expect(readText(card)).toContain('xai_quota.pay_as_you_go_label');
    expect(readText(card)).not.toContain('accounts.quota_details_only');
    expect(findQuotaBarByWindow(card, 'billing').props.className).toContain('quotaBarBad');
    expect(findQuotaBarByWindow(card, 'pay-as-you-go').props.className).toContain('quotaBarBad');
  });

  it('keeps healthy xAI fallback bars independent from an exhausted hidden product quota', async () => {
    const file = {
      name: 'xai-hidden-product-exhausted.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-hidden-product-exhausted-1',
      account: 'xai-hidden-product@example.com',
      priority: 0,
      disabled: false,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      billing: {
        periodType: 'monthly',
        usagePercent: 20,
        periodStart: '2026-08-01T00:00:00Z',
        periodEnd: '2026-09-01T00:00:00Z',
        productUsage: [{ product: 'Grok Code Fast', usagePercent: 100 }],
        monthlyLimitCents: 10_000,
        usedCents: 2_000,
        includedUsedCents: 2_000,
        onDemandCapCents: 5_000,
        onDemandUsedCents: 500,
        onDemandUsedPercent: 10,
        billingPeriodStart: '2026-08-01T00:00:00Z',
        billingPeriodEnd: '2026-09-01T00:00:00Z',
        usedPercent: 20,
      },
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('xai_quota.monthly_credits');
    expect(readText(card)).toContain('xai_quota.pay_as_you_go_label');
    expect(readText(card)).not.toContain('Grok Code Fast');
    expect(findQuotaBarByWindow(card, 'billing').props.className).toContain('quotaBarGood');
    expect(findQuotaBarByWindow(card, 'pay-as-you-go').props.className).toContain('quotaBarGood');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    expect(readText(renderer.root.findByProps({ 'data-quota-window-group': 'other' }))).toContain(
      'Grok Code Fast'
    );
  });

  it('keeps a fixed xAI billing period in detail other mode while showing billing and PAYG fallbacks', async () => {
    const file = {
      name: 'xai-fixed-billing.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-fixed-billing-1',
      account: 'xai-fixed-billing@example.com',
      priority: 0,
      disabled: false,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      billing: {
        periodType: 'monthly',
        usagePercent: 20,
        periodStart: '2026-08-01T00:00:00Z',
        periodEnd: '2026-09-01T00:00:00Z',
        productUsage: [{ product: 'Grok Code Fast', usagePercent: 20 }],
        monthlyLimitCents: 10_000,
        usedCents: 2_000,
        includedUsedCents: 2_000,
        onDemandCapCents: 5_000,
        onDemandUsedCents: 1_750,
        onDemandUsedPercent: 35,
        billingPeriodStart: '2026-08-01T00:00:00Z',
        billingPeriodEnd: '2026-09-01T00:00:00Z',
        usedPercent: 20,
      },
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');
    const cardText = readText(card);
    expect(cardText).not.toContain('accounts.quota_details_only');
    expect(cardText).not.toContain('accounts.quota_source_none');
    expect(cardText).toContain('xai_quota.monthly_credits');
    expect(cardText).toContain('xai_quota.pay_as_you_go_label');
    expect(cardText).not.toContain('Grok Code Fast');
    expect(quotaRegion.props['aria-label']).toContain('xai_quota.monthly_credits');
    expect(quotaRegion.props['aria-label']).toContain('xai_quota.pay_as_you_go_label');

    await act(async () => {
      findAccountDetailRegion(renderer, selectionKey, 'quota').props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    const standardGroup = renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' });
    const otherGroup = renderer.root.findByProps({ 'data-quota-window-group': 'other' });
    expect(standardGroup).toHaveLength(0);
    expect(otherGroup.findAllByType(QuotaWindowCard)).toHaveLength(4);
    expect(readText(otherGroup)).toContain('xai_quota.monthly_credits');
    expect(readText(otherGroup)).toContain('Grok Code Fast');
  });

  it('keeps xAI weekly credits standard-first without adding monthly or PAYG windows', async () => {
    const file = {
      name: 'xai-weekly.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-weekly-1',
      account: 'xai-weekly@example.com',
      priority: 0,
      disabled: false,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      billing: {
        periodType: 'weekly',
        usagePercent: 20,
        periodStart: '2026-08-31T00:00:00Z',
        periodEnd: '2026-09-07T00:00:00Z',
        monthlyLimitCents: 10_000,
        usedCents: 2_000,
        includedUsedCents: 2_000,
        onDemandCapCents: 5_000,
        onDemandUsedCents: 1_750,
        onDemandUsedPercent: 35,
        billingPeriodStart: '2026-09-01T00:00:00Z',
        billingPeriodEnd: '2026-10-01T00:00:00Z',
        usedPercent: 20,
      },
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('Weekly');
    expect(readText(card)).not.toContain('Billing');
    expect(readText(card)).not.toContain('Pay-As-You-Go');
    expect(quotaRegion.props['aria-label']).toContain('Weekly');
    expect(quotaRegion.props['aria-label']).not.toContain('Billing');
  });

  it('renders xAI weekly and product quota observations for unconfirmed plan without billing/PAYG windows or disable recommendation (issue #744)', async () => {
    const file = {
      name: 'xai-issue-744.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-744-1',
      account: 'xai-744@example.com',
      priority: 0,
      disabled: false,
      planType: null,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      billing: {
        periodType: 'weekly',
        usagePercent: 2,
        periodStart: '2026-09-11T13:42:16.586061+00:00',
        periodEnd: '2026-09-18T13:42:16.586061+00:00',
        productUsage: [{ product: 'GrokBuild', usagePercent: 2 }],
        monthlyLimitCents: 0,
        usedCents: 0,
        includedUsedCents: 0,
        onDemandCapCents: 0,
        onDemandUsedCents: 0,
        onDemandUsedPercent: null,
        billingPeriodStart: '2026-09-01T00:00:00Z',
        billingPeriodEnd: '2026-10-01T00:00:00Z',
        usedPercent: 0,
      },
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('Weekly');
    expect(readText(card)).toContain('98%');
    expect(readText(card)).not.toContain('Billing');
    expect(readText(card)).not.toContain('Pay-As-You-Go');
    expect(readText(card)).not.toContain('SuperGrok');
    expect(readText(card)).not.toContain('Heavy');

    expect(readText(card)).not.toContain('disable');
    expect(readText(card)).not.toContain('recommend_disable');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    const standardGroup = renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' });
    expect(standardGroup.length).toBeGreaterThan(0);
    expect(readText(standardGroup[0])).toContain('xai_quota.weekly_credits');
    expect(readText(standardGroup[0])).toContain('98%');

    const otherGroup = renderer.root.findByProps({ 'data-quota-window-group': 'other' });
    expect(readText(otherGroup)).toContain('GrokBuild');
    expect(readText(otherGroup)).toContain('98%');
    expect(readText(otherGroup)).not.toContain('xai_quota.monthly_credits');
    expect(readText(otherGroup)).not.toContain('xai_quota.pay_as_you_go_label');
  });

  it('renders Kimi summary-only quota on the account card', async () => {
    const file = {
      name: 'kimi-summary.json',
      type: 'kimi',
      provider: 'kimi',
      authIndex: 'kimi-summary-1',
      account: 'kimi-summary@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    const rows = buildKimiQuotaRows(
      {
        usage: {
          used: 20,
          limit: 100,
        },
      },
      { observedAtMs: Date.parse('2026-07-29T10:00:00Z') }
    );
    mocks.quotaState.kimiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      rows,
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('Weekly');
    expect(readText(card)).not.toContain('accounts.quota_details_only');
    expect(quotaRegion.props['aria-label']).toContain('Weekly');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    expect(renderer.root.findAllByType(QuotaWindowCard)).toHaveLength(1);
  });

  it('keeps Kimi scoped usage summaries in quota details', async () => {
    const file = {
      name: 'kimi-scoped-summary.json',
      type: 'kimi',
      provider: 'kimi',
      authIndex: 'kimi-scoped-summary-1',
      account: 'kimi-scoped-summary@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    const rows = buildKimiQuotaRows(
      {
        usages: [
          {
            scope: 'FEATURE_CHAT',
            detail: { used: 20, limit: 100 },
          },
        ],
      },
      { observedAtMs: Date.parse('2026-07-29T10:00:00Z') }
    );
    expect(rows[0]?.id).toBe('usage-0-summary');
    mocks.files = [file];
    mocks.quotaState.kimiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      rows,
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('accounts.quota_details_only');
    expect(quotaRegion.props['aria-label']).toContain('accounts.quota_details_only');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    expect(renderer.root.findAllByType(QuotaWindowCard)).toHaveLength(1);
    expect(readText(renderer.root)).toContain('kimi_quota.scoped_weekly_limit');
  });

  it('keeps Claude model-scoped-only quota in quota details', async () => {
    const file = {
      name: 'claude-model-only.json',
      type: 'claude',
      provider: 'claude',
      authIndex: 'claude-model-only-1',
      account: 'claude-model-only@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.claudeQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [
        {
          id: 'opus-model',
          label: 'Opus model quota',
          usedPercent: 70,
          resetLabel: 'later',
          resetAtMs: Date.now() + 7 * 24 * 60 * 60 * 1000,
          limitWindowSeconds: null,
          modelScope: { kind: 'models', models: ['claude-opus-4-1'], complete: true },
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('accounts.quota_details_only');
    expect(quotaRegion.props['aria-label']).toContain('accounts.quota_details_only');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    expect(renderer.root.findAllByType(QuotaWindowCard)).toHaveLength(1);
    expect(readText(renderer.root)).toContain('Opus model quota');
  });

  it('localizes snapshot-only Claude extra usage quota details', async () => {
    const file = {
      name: 'claude-extra-usage-snapshot.json',
      type: 'claude',
      provider: 'claude',
      authIndex: 'claude-extra-usage-snapshot-1',
      account: 'claude-extra-usage-snapshot@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=quota`,
    };
    vi.mocked(accountQuotaSnapshotApi.query).mockResolvedValue({
      generated_at_ms: 2_000,
      items: [
        {
          row_key: selectionKey,
          account_key: selectionKey,
          provider: 'claude',
          windows: [
            {
              provider_window_id: 'extra-usage',
              window_kind: 'monthly',
              window_mode: 'unknown',
              model_scope_kind: 'all',
              source: 'api_query',
              observed_at_ms: 2_000,
              boundary_accuracy: 'unknown',
              used_percent: 30,
              remaining_percent: 70,
              stale: false,
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const otherGroup = renderer.root.findByProps({ 'data-quota-window-group': 'other' });
    expect(otherGroup.findAllByProps({ 'data-quota-card-mode': 'other' })).toHaveLength(1);
    expect(readText(otherGroup)).toContain('claude_quota.extra_usage_label');
    expect(readText(otherGroup)).not.toContain('extra-usage');
  });

  it('localizes snapshot-only Meta window and weekly quota details', async () => {
    const file = {
      name: 'meta-snapshot-only.json',
      type: 'meta',
      provider: 'meta',
      authIndex: 'meta-snapshot-only-1',
      account: 'meta-snapshot-only@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=quota`,
    };
    vi.mocked(accountQuotaSnapshotApi.query).mockResolvedValue({
      generated_at_ms: 2_000,
      items: [
        {
          row_key: selectionKey,
          account_key: selectionKey,
          provider: 'meta',
          windows: [
            {
              provider_window_id: 'meta:window',
              window_kind: 'five_hour',
              window_mode: 'fixed',
              model_scope_kind: 'all',
              source: 'api_query',
              observed_at_ms: 2_000,
              boundary_accuracy: 'exact',
              used_percent: 25,
              remaining_percent: 75,
              stale: false,
            },
            {
              provider_window_id: 'meta:weekly',
              window_kind: 'weekly',
              window_mode: 'unknown',
              model_scope_kind: 'all',
              source: 'api_query',
              observed_at_ms: 2_000,
              boundary_accuracy: 'exact',
              used_percent: 40,
              remaining_percent: 60,
              stale: false,
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const quotaTab = renderer.root.findByType(AccountQuotaTab);
    const quotaText = readText(quotaTab);
    expect(quotaText).toContain('meta_quota.window');
    expect(quotaText).not.toContain('accounts.detail_snapshot_window_five_hour');
    expect(quotaText).toContain('meta_quota.weekly');
    expect(quotaText).not.toContain('accounts.detail_snapshot_window_weekly');

    const windows = quotaTab.props.detailView.quota.windows;
    expect(windows.find((w: { providerWindowId: string }) => w.providerWindowId === 'meta:window')?.label).toBe('meta_quota.window');
    expect(windows.find((w: { providerWindowId: string }) => w.providerWindowId === 'meta:weekly')?.label).toBe('meta_quota.weekly');
  });

  it('renders live Meta quota window and weekly in accounts list', async () => {
    const file = {
      name: 'meta-live.json',
      type: 'meta',
      provider: 'meta',
      authIndex: 'meta-live-1',
      account: 'meta-live@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.metaQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      observedAtMs: 2_000,
      plan: 'free',
      isSubscriptionActive: null,
      quotaInventoryObserved: true,
      windows: [
        {
          id: 'window',
          usedPercent: 20,
          resetAtMs: 1_700_000_000_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 3600,
          quotaProgressObservedAtMs: 2_000,
        },
        {
          id: 'weekly',
          usedPercent: 40,
          resetAtMs: 1_700_500_000_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: null,
          quotaProgressObservedAtMs: 2_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    expect(card).toBeDefined();

    const windowSpans = card.findAll((node) => Boolean(node.props['data-account-quota-window']));
    expect(windowSpans).toHaveLength(2);
    expect(windowSpans[0].props['data-account-quota-window']).toBe('meta:window');
    expect(windowSpans[1].props['data-account-quota-window']).toBe('meta:weekly');

    const cardText = readText(card);
    expect(cardText).toContain('80%');
    expect(cardText).toContain('Weekly');
    expect(cardText).toContain('60%');
    expect(cardText).not.toContain('accounts.quota_details_only');
  });

  it('renders Meta quota windows in accounts list when both windowMode are unknown', async () => {
    const file = {
      name: 'meta-unknown.json',
      type: 'meta',
      provider: 'meta',
      authIndex: 'meta-unknown-1',
      account: 'meta-unknown@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.metaQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      observedAtMs: 2_000,
      plan: 'free',
      isSubscriptionActive: null,
      quotaInventoryObserved: true,
      windows: [
        {
          id: 'window',
          usedPercent: 25,
          resetAtMs: 1_700_000_000_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: null,
          quotaProgressObservedAtMs: 2_000,
        },
        {
          id: 'weekly',
          usedPercent: 50,
          resetAtMs: 1_700_500_000_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: null,
          quotaProgressObservedAtMs: 2_000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    expect(card).toBeDefined();

    const windowSpans = card.findAll((node) => Boolean(node.props['data-account-quota-window']));
    expect(windowSpans).toHaveLength(2);
    expect(windowSpans[0].props['data-account-quota-window']).toBe('meta:window');
    expect(windowSpans[1].props['data-account-quota-window']).toBe('meta:weekly');

    const cardText = readText(card);
    expect(cardText).toContain('75%');
    expect(cardText).toContain('Weekly');
    expect(cardText).toContain('50%');
    expect(cardText).not.toContain('accounts.quota_details_only');
  });

  it('keeps Kimi standard windows alongside top-level summary data', async () => {
    const file = {
      name: 'kimi-standard.json',
      type: 'kimi',
      provider: 'kimi',
      authIndex: 'kimi-standard-1',
      account: 'kimi-standard@example.com',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.kimiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      rows: [
        {
          id: 'summary',
          label: 'Kimi quota summary',
          used: 20,
          limit: 100,
          resetAtMs: null,
          limitWindowSeconds: null,
        },
        {
          id: 'five-hour',
          label: 'Five Hour Limit',
          used: 30,
          limit: 100,
          resetAtMs: Date.now() + 4 * 60 * 60 * 1000,
          limitWindowSeconds: 5 * 60 * 60,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);

    expect(readText(card)).toContain('5h');
    expect(readText(card)).toContain('accounts.col_quota');
    expect(readText(card)).not.toContain('accounts.quota_details_only');
  });

  it('renders Antigravity Pro model groups in the quota matrix and keeps them in quota details', async () => {
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.files = [
      {
        name: 'antigravity-pro-matrix.json',
        type: 'antigravity',
        provider: 'antigravity',
        authIndex: 'antigravity-pro-matrix-04',
        account: 'AG Pro Matrix',
        label: 'Antigravity Pro Matrix',
        priority: 0,
        disabled: false,
      } as AuthFileItem,
    ];
    mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(mocks.files[0], {
      status: 'success',
      subscription: { plan: 'pro', tierName: 'Pro', tierId: 'g1-pro' },
      groups: [
        {
          id: 'gemini-models',
          label: 'Gemini Models',
          description: 'Models within this group: Gemini Flash, Gemini Pro',
          models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
          buckets: [
            {
              id: 'gemini-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.96,
              resetTime: '2026-07-09T12:00:00Z',
            },
            {
              id: 'gemini-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.04,
              resetTime: '2026-07-15T12:00:00Z',
            },
          ],
        },
        {
          id: 'claude-gpt-models',
          label: 'Claude and GPT models',
          description: 'Models within this group: Claude Sonnet, GPT-OSS',
          models: ['claude-sonnet-4-5', 'gpt-oss-120b-medium'],
          buckets: [
            {
              id: '3p-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.11,
              resetTime: '2026-07-09T11:00:00Z',
            },
            {
              id: '3p-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.19,
              resetTime: '2026-07-13T12:00:00Z',
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(mocks.files[0]));
    const quotaRegion = findGridQuotaRegion(renderer, getAuthFileSelectionKey(mocks.files[0]));
    const cardWindows = card.findAll(
      (node) => typeof node.props['data-account-quota-window'] === 'string'
    );
    expect(cardWindows).toHaveLength(4);
    expect(cardWindows.map((window) => window.props['data-account-quota-window'])).toEqual([
      'claude-gpt-models:3p-5h',
      'claude-gpt-models:3p-weekly',
      'gemini-models:gemini-5h',
      'gemini-models:gemini-weekly',
    ]);
    expect(card.findAll((node) => typeof node.props['data-account-quota-group'] === 'string'))
      .toHaveLength(2);
    expect(readText(card)).not.toContain('accounts.quota_details_only');
    expect(readText(card)).toContain('Gemini');
    expect(readText(card)).toContain('Claude');
    expect(quotaRegion.props.title).toContain('Claude');
    expect(quotaRegion.props.title).toContain('Gemini');

    await act(async () => {
      findGridQuotaRegion(renderer, getAuthFileSelectionKey(mocks.files[0])).props.onClick({
        stopPropagation: vi.fn(),
      });
    });

    const modelQuotaGroup = renderer.root.findByProps({ 'data-quota-window-group': 'model' });
    expect(modelQuotaGroup.findAllByType(QuotaWindowCard)).toHaveLength(4);
    expect(readText(modelQuotaGroup)).toContain('antigravity_quota.group_claude_gpt_models');
    expect(readText(modelQuotaGroup)).toContain('antigravity_quota.group_gemini_models');
    expect(renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' })).toHaveLength(0);
  });

  it('keeps all Antigravity Pro quota windows, including Gemini 4 Argon, in grid and table views', async () => {
    const file = {
      name: 'antigravity-pro-argon.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-pro-argon-01',
      account: 'AG Pro Argon',
      label: 'Antigravity Pro Argon',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      subscription: { plan: 'pro', tierName: 'Pro', tierId: 'g1-pro' },
      groups: [
        {
          id: 'gemini-models',
          label: 'Gemini Models',
          buckets: [
            {
              id: 'gemini-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.96,
              resetTime: '2027-07-09T12:00:00Z',
            },
            {
              id: 'gemini-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.04,
              resetTime: '2027-07-15T12:00:00Z',
            },
          ],
        },
        {
          id: 'claude-gpt-models',
          label: 'Claude and GPT models',
          buckets: [
            {
              id: '3p-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.11,
              resetTime: '2027-07-09T11:00:00Z',
            },
            {
              id: '3p-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.19,
              resetTime: '2027-07-13T12:00:00Z',
            },
          ],
        },
        {
          id: 'gemini-4-argon',
          label: 'Gemini 4 Argon',
          buckets: [
            {
              id: 'gemini-argon-wtu-weekly',
              label: 'Gemini 4 Argon Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.57,
              resetTime: '2027-07-15T12:00:00Z',
            },
          ],
        },
      ],
    });
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const gridWindows = card.findAll(
      (node) => typeof node.props['data-account-quota-window'] === 'string'
    );
    expect(gridWindows.map((window) => window.props['data-account-quota-window'])).toEqual([
      'claude-gpt-models:3p-5h',
      'claude-gpt-models:3p-weekly',
      'gemini-models:gemini-5h',
      'gemini-models:gemini-weekly',
      'gemini-4-argon:gemini-argon-wtu-weekly',
    ]);
    expect(card.findAll((node) => typeof node.props['data-account-quota-group'] === 'string'))
      .toHaveLength(3);
    expect(readText(card)).toContain('Argon Weekly');

    const tableButton = renderer.root.find(
      (node) => node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_table'
    );
    await act(async () => {
      tableButton.props.onClick();
      await Promise.resolve();
    });
    await flushPromises();

    const tableCard = findAccountCardByKey(renderer, selectionKey);
    const tableWindows = tableCard.findAll(
      (node) => typeof node.props['data-account-quota-window'] === 'string'
    );
    expect(tableWindows.map((window) => window.props['data-account-quota-window'])).toEqual([
      'claude-gpt-models:3p-5h',
      'gemini-models:gemini-5h',
      'claude-gpt-models:3p-weekly',
      'gemini-models:gemini-weekly',
      'gemini-4-argon:gemini-argon-wtu-weekly',
    ]);
    expect(readText(tableCard)).toContain('Argon Weekly');
  });

  it('renders Antigravity Free model groups in the quota matrix and keeps them in quota details', async () => {
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.files = [
      {
        name: 'antigravity-free-weekly.json',
        type: 'antigravity',
        provider: 'antigravity',
        authIndex: 'antigravity-free-weekly-05',
        account: 'AG Free Seat',
        label: 'Antigravity Free Weekly',
        priority: 0,
        disabled: false,
      } as AuthFileItem,
    ];
    mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(mocks.files[0], {
      status: 'success',
      subscription: { plan: 'free', tierName: 'Free', tierId: 'g1-free' },
      groups: [
        {
          id: 'gemini-models',
          label: 'Gemini Models',
          description: 'Models within this group: Gemini Flash, Gemini Pro',
          models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
          buckets: [
            {
              id: 'gemini-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.76,
              resetTime: '2026-07-15T12:00:00Z',
            },
          ],
        },
        {
          id: 'claude-gpt-models',
          label: 'Claude and GPT models',
          description: 'Models within this group: Claude Sonnet, GPT-OSS',
          models: ['claude-sonnet-4-5', 'gpt-oss-120b-medium'],
          buckets: [
            {
              id: '3p-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.31,
              resetTime: '2026-07-13T12:00:00Z',
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(mocks.files[0]));
    expect(
      card.findAll((node) => typeof node.props['data-account-quota-window'] === 'string')
    ).toHaveLength(2);
    expect(readText(card)).not.toContain('accounts.quota_details_only');
    expect(readText(card)).toContain('Gemini');
    expect(readText(card)).toContain('Claude');

    await act(async () => {
      findGridQuotaRegion(renderer, getAuthFileSelectionKey(mocks.files[0])).props.onClick({
        stopPropagation: vi.fn(),
      });
    });

    const modelQuotaGroup = renderer.root.findByProps({ 'data-quota-window-group': 'model' });
    expect(modelQuotaGroup.findAllByType(QuotaWindowCard)).toHaveLength(2);
    expect(readText(modelQuotaGroup)).toContain('antigravity_quota.group_claude_gpt_models');
    expect(readText(modelQuotaGroup)).toContain('antigravity_quota.group_gemini_models');
    expect(renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' })).toHaveLength(0);
  });

  it('keeps a retained Antigravity matrix visible with error-tone bars after refresh failure', async () => {
    const file = {
      name: 'antigravity-retained-error.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-retained-error-01',
      account: 'AG Retained Error',
      label: 'Antigravity Retained Error',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      error: 'refresh failed',
      errorStatus: 500,
      failedAtMs: Date.now(),
      subscription: { plan: 'pro', tierName: 'Pro', tierId: 'g1-pro' },
      groups: [
        {
          id: 'gemini-models',
          label: 'Gemini Models',
          buckets: [
            {
              id: 'gemini-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.96,
              resetTime: '2026-07-09T12:00:00Z',
            },
            {
              id: 'gemini-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.8,
              resetTime: '2026-07-15T12:00:00Z',
            },
          ],
        },
        {
          id: 'claude-gpt-models',
          label: 'Claude and GPT models',
          buckets: [
            {
              id: 'claude-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.6,
              resetTime: '2026-07-09T11:00:00Z',
            },
            {
              id: 'claude-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.4,
              resetTime: '2026-07-13T12:00:00Z',
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(
      card.findAll((node) => typeof node.props['data-account-quota-window'] === 'string')
    ).toHaveLength(4);
    expect(readText(card)).toContain('5h');
    expect(readText(card)).toContain('Gemini');
    expect(readText(card)).toContain('Claude');
    const quotaBars = card.findAll(
      (node) =>
        node.type === 'span' &&
        typeof node.props.className === 'string' &&
        node.props.className.includes('quotaBar')
    );
    expect(quotaBars.length).toBeGreaterThan(0);
    quotaBars.forEach((bar) => {
      expect(bar.props.className).toContain('quotaBarBad');
    });

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });
    await flushPromises();

    expect(renderer.root.findByProps({ 'data-quota-window-group': 'model' })).toBeTruthy();
    expect(renderer.root.findAllByType(QuotaWindowCard)).toHaveLength(4);
  });

  it('renders a single Antigravity model group through the ordinary quota fallback', async () => {
    const file = {
      name: 'antigravity-single-group.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-single-group-01',
      account: 'AG Single Group',
      label: 'Antigravity Single Group',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      subscription: { plan: 'free', tierName: 'Free', tierId: 'g1-free' },
      groups: [
        {
          id: 'gemini-models',
          label: 'Gemini Models',
          description: 'Models within this group: Gemini Flash, Gemini Pro',
          models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
          buckets: [
            {
              id: 'gemini-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.76,
              resetTime: '2026-07-15T12:00:00Z',
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(card.findAllByProps({ 'data-account-quota-matrix': selectionKey })).toHaveLength(0);
    expect(readText(card)).toContain('Gemini');
    expect(readText(card)).toContain('Weekly');
    expect(readText(card)).not.toContain('accounts.quota_details_only');
    expect(quotaRegion.props['aria-label']).toContain('76%');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });

    expect(renderer.root.findByProps({ 'data-quota-window-group': 'model' })).toBeTruthy();
    expect(
      renderer.root
        .findByProps({ 'data-quota-window-group': 'model' })
        .findAllByType(QuotaWindowCard)
    ).toHaveLength(1);
  });

  it('renders incomplete Antigravity matrix windows through the ordinary fallback', async () => {
    const file = {
      name: 'antigravity-incomplete-matrix.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-incomplete-matrix-01',
      account: 'AG Incomplete Matrix',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      subscription: { plan: 'pro', tierName: 'Pro', tierId: 'g1-pro' },
      groups: [
        {
          id: 'gemini-models',
          label: 'Gemini Models',
          buckets: [
            {
              id: 'gemini-5h',
              label: 'Five Hour Limit',
              window: '5h',
              remainingFraction: 0.1,
              resetTime: '2026-07-09T12:00:00Z',
            },
          ],
        },
        {
          id: 'claude-gpt-models',
          label: 'Claude and GPT models',
          buckets: [
            {
              id: 'claude-weekly',
              label: 'Weekly Limit',
              window: 'weekly',
              remainingFraction: 0.8,
              resetTime: '2026-07-13T12:00:00Z',
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);

    expect(card.findAllByProps({ 'data-account-quota-matrix': selectionKey })).toHaveLength(0);
    expect(readText(card)).toContain('Gemini');
    expect(readText(card)).toContain('Claude');
    expect(readText(card)).toContain('5h');
    expect(readText(card)).toContain('Weekly');
    expect(readText(card)).not.toContain('accounts.quota_details_only');
    expect(findQuotaBarByWindow(card, 'gemini-models:gemini-5h').props.className).toContain(
      'quotaBarWarn'
    );
    expect(findQuotaBarByWindow(card, 'claude-gpt-models:claude-weekly').props.className).toContain(
      'quotaBarGood'
    );

    await act(async () => {
      findAccountDetailRegion(renderer, selectionKey, 'quota').props.onClick({ stopPropagation: vi.fn() });
    });

    const modelQuotaGroup = renderer.root.findByProps({ 'data-quota-window-group': 'model' });
    expect(modelQuotaGroup.findAllByType(QuotaWindowCard)).toHaveLength(2);
  });

  it('prioritizes an Antigravity matrix when standard and model-family windows coexist', async () => {
    const file = {
      name: 'antigravity-mixed-standard.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-mixed-standard-01',
      account: 'AG Mixed Standard',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    const nowMs = Date.now();
    const makeMatrixWindow = (
      key: string,
      kind: 'five_hour' | 'weekly',
      groupLabel: string,
      remainingPercent: number
    ) =>
      buildAccountQuotaDisplayWindow({
        key,
        label: kind === 'five_hour' ? 'Five Hour Limit' : 'Weekly Limit',
        kind,
        remainingPercent,
        usedPercent: 100 - remainingPercent,
        resetLabel: 'later',
        resetAtMs: nowMs + 6 * 60 * 60 * 1000,
        limitWindowSeconds: kind === 'five_hour' ? 5 * 60 * 60 : 7 * 24 * 60 * 60,
        groupLabel,
        modelScope: {
          kind: 'family',
          key: groupLabel.includes('Gemini') ? 'gemini' : 'claude_gpt',
          complete: true,
        },
        source: 'antigravity',
        windowMode: 'fixed',
        nowMs,
      });
    const standardWindow = buildAccountQuotaDisplayWindow({
      key: 'account-weekly',
      label: 'Account Weekly',
      kind: 'weekly',
      remainingPercent: 70,
      usedPercent: 30,
      resetLabel: 'later',
      resetAtMs: nowMs + 6 * 24 * 60 * 60 * 1000,
      limitWindowSeconds: 7 * 24 * 60 * 60,
      modelScope: { kind: 'all', complete: true },
      source: 'antigravity',
      windowMode: 'fixed',
      nowMs,
    });
    mocks.files = [file];
    mocks.quotaDisplayWindowsOverride = [
      standardWindow,
      makeMatrixWindow('gemini-5h', 'five_hour', 'Gemini Models', 96),
      makeMatrixWindow('gemini-weekly', 'weekly', 'Gemini Models', 4),
      makeMatrixWindow('claude-5h', 'five_hour', 'Claude and GPT models', 11),
      makeMatrixWindow('claude-weekly', 'weekly', 'Claude and GPT models', 19),
    ];

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(
      card.findAll((node) => typeof node.props['data-account-quota-window'] === 'string')
    ).toHaveLength(1);
    expect(quotaRegion.props['aria-label']).toContain('Weekly');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
    });

    expect(
      renderer.root
        .findByProps({ 'data-quota-window-group': 'standard' })
        .findAllByType(QuotaWindowCard)
    ).toHaveLength(1);
    expect(
      renderer.root
        .findByProps({ 'data-quota-window-group': 'model' })
        .findAllByType(QuotaWindowCard)
    ).toHaveLength(4);
  });

  it('keeps an Antigravity matrix non-interactive while selection mode is active', async () => {
    const file = {
      name: 'antigravity-selection-matrix.json',
      type: 'antigravity',
      provider: 'antigravity',
      authIndex: 'antigravity-selection-matrix-01',
      account: 'AG Selection Matrix',
      priority: 0,
      disabled: false,
    } as AuthFileItem;
    const nowMs = Date.now();
    const makeMatrixWindow = (key: string, kind: 'five_hour' | 'weekly', groupLabel: string) =>
      buildAccountQuotaDisplayWindow({
        key,
        label: kind === 'five_hour' ? 'Five Hour Limit' : 'Weekly Limit',
        kind,
        remainingPercent: 60,
        usedPercent: 40,
        resetLabel: 'later',
        resetAtMs: nowMs + 6 * 60 * 60 * 1000,
        limitWindowSeconds: kind === 'five_hour' ? 5 * 60 * 60 : 7 * 24 * 60 * 60,
        groupLabel,
        modelScope: {
          kind: 'family',
          key: groupLabel.includes('Gemini') ? 'gemini' : 'claude_gpt',
          complete: true,
        },
        source: 'antigravity',
        windowMode: 'fixed',
        nowMs,
      });
    mocks.files = [file];
    mocks.quotaDisplayWindowsOverride = [
      makeMatrixWindow('gemini-5h', 'five_hour', 'Gemini Models'),
      makeMatrixWindow('gemini-weekly', 'weekly', 'Gemini Models'),
      makeMatrixWindow('claude-5h', 'five_hour', 'Claude and GPT models'),
      makeMatrixWindow('claude-weekly', 'weekly', 'Claude and GPT models'),
    ];

    const renderer = await renderAccountsPage();
    const selectionKey = getAuthFileSelectionKey(file);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.selection_mode_enter').props.onClick();
    });

    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');
    expect(quotaRegion.type).toBe('div');
    expect(quotaRegion.props['data-account-detail-trigger']).toBeUndefined();
    expect(quotaRegion.props.onClick).toBeUndefined();
    expect(
      card.findAll((node) => typeof node.props['data-account-quota-window'] === 'string').length
    ).toBeGreaterThan(0);

    await act(async () => {
      card.props.onClick();
    });

    expect(mocks.toggleSelect).toHaveBeenCalledWith(selectionKey);
    expect(renderer.root.findAllByType(AccountQuotaTab)).toHaveLength(0);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('supports view mode switching controls alongside accounts list', async () => {
    mocks.files = [
      {
        ...makeCodexFile('low.json', 'auth-low', 'low@example.com'),
        priority: -1,
        recent_requests: [{ success: 1, failed: 0 }],
      },
      {
        ...makeCodexFile('high.json', 'auth-high', 'high@example.com'),
        priority: 10,
        recent_requests: [{ success: 2, failed: 1 }],
      },
    ];

    const renderer = await renderAccountsPage();

    expect(renderer.root.findAllByType('table')).toHaveLength(0);
    expect(
      renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
    ).toHaveLength(2);
    expect(
      renderer.root.findAll(
        (node) =>
          typeof node.props['aria-label'] === 'string' &&
          node.props['aria-label'].startsWith('accounts.select_account:')
      )
    ).toHaveLength(0);
    expect(getAccountListItemTexts(renderer).join('\n')).toContain('high.json');
    expect(findHostButtonByText(renderer, 'accounts.view_mode_table')).toBeDefined();
    expect(findHostButtonByText(renderer, 'accounts.view_mode_grid')).toBeDefined();
  });

  it('renders the seven localized credential list headers', async () => {
    const renderer = await renderAccountsPage();
    const header = renderer.root.findByProps({ 'data-account-list-header': 'true' });

    expect(header.findAllByType('span').map((node) => readText(node))).toEqual([
      'accounts.list_header_credential',
      'accounts.list_header_plan',
      'accounts.list_header_availability',
      'accounts.list_header_recent_requests',
      'accounts.list_header_historical_usage',
      'accounts.list_header_quota',
      'accounts.list_header_actions',
    ]);

    expect(renderer.root.findAllByProps({ 'data-account-quota-empty': 'true' })).toHaveLength(1);
    expect(treeText(renderer)).toContain('accounts.quota_source_none');
    expect(treeText(renderer)).not.toContain('accounts.quota_details_only');
    expect(treeText(renderer)).not.toContain('SUM');
  });

  it('renders historical usage alongside the quota trigger', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: selectionKey,
          account_key: 'codex@example.com',
          matched: true,
          total_requests: 12,
          success_calls: 10,
          failure_calls: 2,
          total_tokens: 1_200,
          total_cost: 0.12,
          success_rate: 10 / 12,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    const history = findAccountDetailRegion(renderer, selectionKey, 'history');
    expect(history.type).toBe('button');
    expect(history.props['aria-label']).toContain('accounts.history_title:12:1,200:$0.12:83.33%');
    expect(history.findAllByType('strong').map(readText)).toEqual(['12', '1.2K', '$0.12', '83.3%']);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');
    expect(quotaRegion.type).toBe('button');
    expect(quotaRegion.props['data-account-detail-trigger']).toBe('quota');
  });

  describe.each(['table', 'grid'] as const)('historical usage in %s layout', (layout) => {
    const selectionKey = 'history.json\u0000auth-history';
    const item = {
      row_key: selectionKey,
      account_key: 'history@example.com',
      matched: true,
      total_requests: 1_234_567,
      success_calls: 1_218_000,
      failure_calls: 16_567,
      total_tokens: 1_000_190_000,
      total_cost: 12_345.67,
      success_rate: 0.98321,
      first_seen_ms: 1,
      last_seen_ms: 2,
      sync_status: 'ready' as const,
    };

    beforeEach(() => {
      mocks.location = { pathname: '/accounts', search: `?layout=${layout}` };
      mocks.files = [{
        ...makeCodexFile('history.json', 'auth-history', 'history@example.com'),
        success: 9,
        failed: 1,
        recent_requests: [{ success: 9, failed: 1 }],
      }];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([item]));
    });

    it('renders compact historical metrics with exact accessible values and opens quota without bubbling', async () => {
      const renderer = await renderAccountsPage();
      await flushPromises();
      const region = findAccountDetailRegion(renderer, selectionKey, 'history');
      expect(region.type).toBe('button');
      expect(region.props.type).toBe('button');
      expect(region.props['aria-label']).toContain('accounts.detail_tab_quota');
      expect(region.findAllByType('strong').map(readText)).toEqual([
        '1.2M', '1.0B', '$12.35K', '98.3%',
      ]);
      expect(region.findAll((node) => node.type === 'span' && node.props['aria-label'])
        .map((node) => node.props['aria-label'])).toEqual([
        'accounts.history_requests: 1,234,567',
        'accounts.history_tokens: 1,000,190,000',
        'accounts.history_cost: $12,345.67',
        'accounts.history_success: 98.32%',
      ]);
      // The trigger contains phrasing content and has no interactive ancestor or descendants.
      expect(region.findAll((node) => node !== region &&
        (node.type === 'button' || node.type === 'a' || node.props.role === 'button' ||
          node.props.tabIndex !== undefined || node.type === 'div'))).toHaveLength(0);
      for (let parent = region.parent; parent; parent = parent.parent) {
        expect(parent.type).not.toBe('button');
        expect(parent.props.role).not.toBe('button');
      }
      const stopPropagation = vi.fn();
      mocks.navigate.mockClear();
      await act(async () => region.props.onClick({ stopPropagation }));
      await flushPromises();
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
      expect(mocks.navigate).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: expect.stringContaining('tab=quota') }),
        { replace: true }
      );
    });

    it.each(['unmatched', 'error'] as const)('uses only recent requests and success for %s history', async (state) => {
      if (state === 'error') mocks.getAccountHistory.mockRejectedValue(new Error('offline'));
      else mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([]));
      const renderer = await renderAccountsPage();
      await flushPromises();
      const region = findAccountDetailRegion(renderer, selectionKey, 'history');
      expect(region.findAllByType('strong').map(readText)).toEqual(['10', '-', '-', '90.0%']);
      if (state === 'error') expect(readText(region)).toContain('accounts.history_recent_fallback');
    });

    it('shows unavailable without inventing zero metrics when no fallback exists', async () => {
      mocks.files = [makeCodexFile('history.json', 'auth-history', 'history@example.com')];
      mocks.getAccountHistory.mockRejectedValue(new Error('offline'));
      const renderer = await renderAccountsPage();
      await flushPromises();
      const region = findAccountDetailRegion(renderer, selectionKey, 'history');
      expect(region.findAllByType('strong').map(readText)).toEqual(['-', '-', '-', '-']);
      expect(readText(region)).toContain('accounts.history_unavailable');
    });

    it('shows loading followed by syncing using the same history request', async () => {
      const pending = createDeferred<AccountHistoryResponseForTest>();
      mocks.getAccountHistory.mockReturnValue(pending.promise);
      const renderer = await renderAccountsPage();
      await flushPromises();
      expect(readText(findAccountDetailRegion(renderer, selectionKey, 'history')))
        .toContain('accounts.history_loading');
      pending.resolve(makeAccountHistoryResponse([{ ...item, sync_status: 'pending' }]));
      await flushPromises();
      expect(readText(findAccountDetailRegion(renderer, selectionKey, 'history')))
        .toContain('accounts.history_syncing');
      expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);
    });

    it('does not request history when Request Monitoring is unavailable', async () => {
      mocks.files = [makeCodexFile('history.json', 'auth-history', 'history@example.com')];
      mocks.panelFeatureAvailability.requestMonitoringAvailable = false;
      const renderer = await renderAccountsPage();
      await flushPromises();
      expect(mocks.getAccountHistory).not.toHaveBeenCalled();
      expect(findAccountDetailRegion(renderer, selectionKey, 'history').findAllByType('strong')
        .map(readText)).toEqual(['-', '-', '-', '-']);
    });

    it('leaves history non-interactive in selection mode and preserves row selection', async () => {
      const renderer = await renderAccountsPage();
      await act(async () => {
        findHostButtonByText(renderer, 'accounts.selection_mode_enter').props.onClick();
      });
      const region = findAccountDetailRegion(renderer, selectionKey, 'history');
      expect(region.type).toBe('div');
      expect(region.props.onClick).toBeUndefined();
      expect(region.props.tabIndex).toBeUndefined();
      expect(region.props['data-account-detail-trigger']).toBeUndefined();
      mocks.navigate.mockClear();
      await act(async () => findAccountCardByKey(renderer, selectionKey).props.onClick());
      expect(mocks.toggleSelect).toHaveBeenCalledWith(selectionKey);
      expect(mocks.navigate).not.toHaveBeenCalled();
      expect(renderer.root.findAllByType(AccountQuotaTab)).toHaveLength(0);
    });
  });

  it('opens the quota detail from the full quota information region', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [
        makeCodexQuotaWindow({
          resetAtMs: Date.now() + 5 * 60 * 60 * 1000 - 60_000,
        }),
      ],
    });

    const renderer = await renderAccountsPage();
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(quotaRegion.type).toBe('button');
    expect(quotaRegion.props['data-account-detail-trigger']).toBe('quota');
    const quotaLabel = quotaRegion.props['aria-label'] as string;
    expect(quotaLabel).toContain('accounts.list_header_quota');
    expect(quotaLabel).toContain('5h');
    expect(quotaLabel).toContain('80%');
    expect(quotaLabel).toContain('accounts.open_detail:codex.json');
    expect(quotaLabel).toContain('accounts.detail_tab_quota');
    expect(quotaRegion.findAllByType('div')).toHaveLength(0);
    expect(readText(quotaRegion)).toContain('5h');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
      await Promise.resolve();
    });
    await flushPromises();

    expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
    expect(findHostButtonByText(renderer, 'accounts.detail_tab_quota').props['aria-selected']).toBe(
      true
    );
    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/accounts',
        search: `?account=${encodeURIComponent(selectionKey)}&tab=quota`,
      },
      { replace: true }
    );
  });

  it('renders plan presentation in main list card', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      planType: 'plus',
      windows: [],
    });
    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, selectionKey);
    expect(readText(card)).toContain('Plus');
  });

  it('keeps a details-only quota region openable when only model quota exists', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [
        makeCodexQuotaWindow({
          id: 'spark-model',
          label: 'Spark model quota',
          resetAtMs: Date.now() + 5 * 60 * 60 * 1000 - 60_000,
          modelScope: { kind: 'family', key: 'codex_spark', complete: true },
        }),
      ],
    });

    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    expect(readText(card)).toContain('accounts.quota_details_only');
    expect(readText(card)).not.toContain('accounts.quota_source_none');
    expect(readText(card)).not.toContain('Spark model quota');
    expect(quotaRegion.props['aria-label']).toContain('accounts.quota_details_only');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
      await Promise.resolve();
    });
    await flushPromises();

    expect(renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' })).toHaveLength(0);
    expect(renderer.root.findByProps({ 'data-quota-window-group': 'model' })).toBeTruthy();
    expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
  });

  it('uses card selection instead of opening details for shortcut regions in selection mode', async () => {
    const selectionKey = getAuthFileSelectionKey(mocks.files[0]);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.selection_mode_enter').props.onClick();
    });

    const card = findAccountCardByKey(renderer, selectionKey);
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');
    expect(quotaRegion.type).toBe('div');
    expect(quotaRegion.props['data-account-detail-trigger']).toBeUndefined();

    await act(async () => {
      card.props.onClick();
      card.props.onClick();
    });

    expect(mocks.toggleSelect).toHaveBeenNthCalledWith(1, selectionKey);
    expect(mocks.toggleSelect).toHaveBeenNthCalledWith(2, selectionKey);
    expect(renderer.root.findAllByType(AccountQuotaTab)).toHaveLength(0);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('keeps shortcut navigation behind the existing dirty configuration guard', async () => {
    const selectionKey = getAuthFileSelectionKey(mocks.files[0]);
    mocks.configurationDirty = true;
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=config`,
    };
    const renderer = await renderAccountsPage();
    const quotaRegion = findAccountDetailRegion(renderer, selectionKey, 'quota');

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
      await Promise.resolve();
    });

    expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props['aria-selected']
    ).toBe(true);

    const firstConfirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onCancel: () => void;
    };
    await act(async () => {
      firstConfirmation.onCancel();
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(renderer.root.findAllByType(AccountQuotaTab)).toHaveLength(0);

    await act(async () => {
      quotaRegion.props.onClick({ stopPropagation: vi.fn() });
      await Promise.resolve();
    });
    const secondConfirmation = mocks.showConfirmation.mock.calls[1]?.[0] as {
      onConfirm: () => void;
    };
    await act(async () => {
      secondConfirmation.onConfirm();
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.configurationReset).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
    expect(mocks.navigate).toHaveBeenCalledWith(
      {
        pathname: '/accounts',
        search: `?account=${encodeURIComponent(selectionKey)}&tab=quota`,
      },
      { replace: true }
    );
  });

  it('shows every standard window while keeping model and other quota in the detail tab', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const nowMs = Date.now();
    const standardWindow = (
      id: string,
      label: string,
      limitWindowSeconds: number,
      usedPercent: number
    ) =>
      makeCodexQuotaWindow({
        id,
        label,
        limitWindowSeconds,
        usedPercent,
        resetAtMs: nowMs + limitWindowSeconds * 1000 - 60_000,
        modelScope: CODEX_MAIN_SCOPE,
      });
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [
        standardWindow('five-hour', 'Five hours', 5 * 60 * 60, 20),
        standardWindow('weekly', 'Weekly', 7 * 24 * 60 * 60, 30),
        standardWindow('monthly', 'Monthly', 30 * 24 * 60 * 60, 40),
        makeCodexQuotaWindow({
          id: 'spark-model',
          label: 'Spark model quota',
          resetAtMs: nowMs + 5 * 60 * 60 * 1000 - 60_000,
          modelScope: { kind: 'family', key: 'codex_spark', complete: true },
        }),
        makeCodexQuotaWindow({
          id: 'billing',
          label: 'Billing credits',
          usedPercent: 10,
          resetLabel: '-',
          resetAtMs: null,
          limitWindowSeconds: null,
          modelScope: { kind: 'all', complete: true },
        }),
      ],
    });

    const renderer = await renderAccountsPage();
    const cardText = getAccountCardText(renderer, selectionKey);
    expect(cardText).toContain('5h');
    expect(cardText).toContain('Weekly');
    expect(cardText).toContain('Monthly');
    expect(cardText).not.toContain('Spark model quota');
    expect(cardText).not.toContain('Billing credits');

    await act(async () => {
      findAccountDetailRegion(renderer, selectionKey, 'quota').props.onClick({ stopPropagation: vi.fn() });
      await Promise.resolve();
    });
    await flushPromises();

    const standardGroup = renderer.root.findByProps({ 'data-quota-window-group': 'standard' });
    const modelGroup = renderer.root.findByProps({ 'data-quota-window-group': 'model' });
    const otherGroup = renderer.root.findByProps({ 'data-quota-window-group': 'other' });
    expect(standardGroup.findAllByType(QuotaWindowCard)).toHaveLength(3);
    expect(modelGroup.findAllByType(QuotaWindowCard)).toHaveLength(1);
    expect(otherGroup.findAllByType(QuotaWindowCard)).toHaveLength(1);
    expect(readText(standardGroup)).toContain('Five hours');
    expect(readText(standardGroup)).toContain('Weekly');
    expect(readText(standardGroup)).toContain('Monthly');
    expect(readText(modelGroup)).toContain('Spark model quota');
    expect(readText(otherGroup)).toContain('Billing credits');
  });

  it('selects account cards by row click while selection mode is active', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.selection_mode_enter').props.onClick();
    });

    const card = renderer.root.findByProps({ 'data-account-card': 'codex.json\u0000auth-1' });
    await act(async () => {
      card.props.onClick();
    });

    expect(mocks.toggleSelect).toHaveBeenCalledWith('codex.json\u0000auth-1');
  });

  it('does not open account details from normal row clicks', async () => {
    const renderer = await renderAccountsPage();
    const card = findAccountCardByKey(renderer, 'codex.json\u0000auth-1');

    expect(card.props.onClick).toBeUndefined();
    expect(treeText(renderer)).not.toContain('accounts.detail_tab_overview');
  });

  it('copies account identity text from the first column with inline feedback', async () => {
    const renderer = await renderAccountsPage();
    const selectionKey = 'codex.json\u0000auth-1';

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'common.copy codex@example.com'
      ).props.onClick({ stopPropagation: vi.fn() });
    });

    expect(copyToClipboard).toHaveBeenLastCalledWith('codex@example.com');
    expect(treeText(renderer)).toContain('accounts.copy_feedback_copied');

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'common.copy codex.json'
      ).props.onClick({ stopPropagation: vi.fn() });
    });

    expect(copyToClipboard).toHaveBeenLastCalledWith('codex.json');

    await act(async () => {
      renderer.unmount();
    });
  });

  it('runs account row actions from the explicit action column', async () => {
    const renderer = await renderAccountsPage();
    const selectionKey = 'codex.json\u0000auth-1';

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'auth_files.models_button'
      ).props.onClick();
      await Promise.resolve();
    });

    expect(mocks.showModels).toHaveBeenCalledWith(mocks.files[0]);
    expect(treeText(renderer)).toContain('auth_files.models_empty');

    const modelsTab = renderer.root
      .findAll((node) => node.type === 'button' && node.props.role === 'tab')
      .find((node) => readText(node.props.children) === 'accounts.detail_tab_models');
    expect(modelsTab?.props['aria-selected']).toBe(true);

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'auth_files.download_button'
      ).props.onClick();
    });
    expect(mocks.handleDownload).toHaveBeenCalledWith('codex.json');

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'auth_files.delete_button'
      ).props.onClick();
    });
    expect(mocks.handleDelete).toHaveBeenCalledWith(mocks.files[0]);

    await act(async () => {
      const statusToggle = findAccountCardInputByAriaLabel(
        renderer,
        selectionKey,
        'auth_files.status_toggle_label'
      );
      expect(statusToggle.props.checked).toBe(true);
      statusToggle.props.onChange({ target: { checked: false } });
      await Promise.resolve();
    });
    expect(mocks.batchSetStatus).toHaveBeenCalledWith(
      [getAuthFilePatchTarget(mocks.files[0])],
      false
    );

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    expect(treeText(renderer)).toContain('accounts.detail_tab_overview');
  });

  it('renders a decision-first overview', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    expect(renderer.root.findAllByProps({ 'data-overview-section': 'decision' })).toHaveLength(1);
    const overviewSectionNames = renderer.root
      .findAll((node) => typeof node.props['data-overview-section'] === 'string')
      .map((node) => node.props['data-overview-section']);
    expect(overviewSectionNames).toEqual([
      'decision',
      'recent-status',
      'capacity',
      'credential',
      'activity',
    ]);
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'recent-status' })).toHaveLength(
      1
    );
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'capacity' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'credential' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'activity' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(0);
    const recentStatusSection = renderer.root.findByProps({
      'data-overview-section': 'recent-status',
    });
    expect(recentStatusSection.props['data-overview-recent-status-empty']).toBe(true);
    expect(
      recentStatusSection.findAllByProps({ 'data-overview-recent-status-empty-message': 'true' })
    ).toHaveLength(1);
    const recentStatusBar = recentStatusSection.findByType(ProviderStatusBar);
    expect(recentStatusBar.props.statusData.blockDetails).toHaveLength(20);
    expect(recentStatusBar.props.statusData.totalSuccess).toBe(0);
    expect(recentStatusBar.props.statusData.totalFailure).toBe(0);
    expect(
      renderer.root.findAllByProps({ 'data-overview-activity-scope': 'recent_snapshot' })
    ).toHaveLength(1);
    const overviewText = treeText(renderer);
    expect(overviewText).toContain('accounts.detail_overview_decision_title');
    expect(overviewText).toContain('accounts.detail_overview_capacity_title');
    expect(overviewText).toContain('accounts.detail_overview_credential_title');
    expect(overviewText).toContain('accounts.detail_overview_activity_title');
    expect(overviewText).toContain('accounts.detail_overview_activity_scope_recent');
    [
      'accounts.detail_overview_decision_eyebrow',
      'accounts.detail_overview_capacity_eyebrow',
      'accounts.detail_overview_credential_eyebrow',
      'accounts.detail_overview_credential_desc',
      'accounts.detail_overview_activity_eyebrow',
      'accounts.detail_overview_activity_source',
    ].forEach((key) => expect(overviewText).not.toContain(key));
  });

  it('aggregates recent request buckets and shows the current status explanation', async () => {
    mocks.files = [
      {
        ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
        recent_requests: [
          { success: 2, failed: 1 },
          { success: 3, failed: 0 },
        ],
        status_message: 'rate_limit_reached',
      } as AuthFileItem,
    ];
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    const recentStatusSection = renderer.root.findByProps({
      'data-overview-section': 'recent-status',
    });
    expect(recentStatusSection.props['data-overview-recent-status-empty']).toBe(false);
    expect(
      recentStatusSection.findAllByProps({ 'data-overview-recent-status-empty-message': 'true' })
    ).toHaveLength(0);
    expect(
      recentStatusSection.findAllByProps({ 'data-overview-recent-status-message': 'true' })
    ).toHaveLength(1);
    expect(readText(recentStatusSection)).toContain('rate_limit_reached');

    const recentStatusBar = recentStatusSection.findByType(ProviderStatusBar);
    expect(recentStatusBar.props.statusData).toMatchObject({
      totalSuccess: 5,
      totalFailure: 1,
    });
    expect(recentStatusBar.props.statusData.blockDetails).toHaveLength(20);
  });

  it('loads and renders matching pending actions in the overview', async () => {
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [
        {
          id: 1,
          actionType: 'reauth',
          status: 'pending',
          provider: 'codex',
          authFileName: 'codex.json',
          authIndex: 'auth-1',
          accountSnapshot: 'codex@example.com',
          authLabel: 'codex@example.com',
          reason: 'expired',
          firstSeenAtMs: 100,
          lastSeenAtMs: 200,
          hitCount: 1,
          createdAtMs: 100,
          updatedAtMs: 200,
        },
      ],
    });
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(1);
    expect(treeText(renderer)).toContain('accounts.detail_overview_attention_candidates');
  });

  it('navigates between the overview and contextual detail tabs', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });

    expect(findHostButtonByText(renderer, 'accounts.detail_tab_quota').props['aria-selected']).toBe(
      true
    );
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_overview').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props.onClick();
    });

    expect(
      findHostButtonByText(renderer, 'accounts.detail_tab_config').props['aria-selected']
    ).toBe(true);
    expect(mocks.configurationEnabledCalls).toContain(true);
  });

  it('uses the fixed seven-day monitoring range for overview activity', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (analyticsRequest.include?.events_page) {
          return makeEventsResponse(makeAnalyticsEvent({}));
        }
        return {
          generated_at_ms: 1,
          granularity: 'day',
          account_stats: [
            {
              id: 'codex-overview',
              account_snapshot: 'codex@example.com',
              auth_label_snapshot: 'codex@example.com',
              auth_provider_snapshot: 'codex',
              auth_indices: ['auth-1'],
              sources: ['codex.json'],
              calls: 8,
              success_rate: 0.875,
              input_tokens: 800,
              output_tokens: 200,
              cost: 0.42,
              last_seen_ms: new Date(2026, 7, 26, 17, 44, 5, 0).getTime(),
            },
          ],
          timeline: [],
        };
      }
    );
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    expect(
      renderer.root.findAllByProps({ 'data-overview-activity-scope': 'monitoring_7d' })
    ).toHaveLength(1);
    const lastActiveMetric = renderer.root.findByProps({
      'data-overview-metric-key': 'lastSeenMs',
    });
    const activitySummaryGrid = renderer.root.findByProps({
      'data-usage-summary-density': 'compact',
    });
    expect(activitySummaryGrid.findAllByProps({ 'data-usage-summary-meta': 'true' })).toHaveLength(
      0
    );
    expect(activitySummaryGrid.findAllByProps({ 'data-usage-summary-chart': 'true' })).toHaveLength(
      0
    );
    expect(activitySummaryGrid.findAllByProps({ role: 'tooltip' })).toHaveLength(0);
    expect(lastActiveMetric.props['data-overview-metric-kind']).toBe('timestamp');
    expect(readText(lastActiveMetric)).toContain('accounts.detail_overview_activity_last_active');
    expect(readText(lastActiveMetric)).toContain('08/26 17:44');
    expect(lastActiveMetric.findByType('strong').props.title).toBeTruthy();
    const overviewCall = mocks.getAnalytics.mock.calls.find(
      (call) => (call[2] as AnalyticsRequestForTest).include?.account_stats === true
    );
    const overviewRequest = overviewCall?.[2] as AnalyticsRequestForTest | undefined;
    expect((overviewRequest?.to_ms ?? 0) - (overviewRequest?.from_ms ?? 0)).toBe(
      7 * 24 * 60 * 60 * 1000
    );
    expect(overviewRequest?.filters).toEqual({
      auth_files: ['codex.json'],
      auth_indices: ['auth-1'],
    });
  });

  it('shows an empty seven-day monitoring state instead of stale recent activity', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockImplementation(defaultGetAnalytics);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    expect(
      renderer.root.findAllByProps({ 'data-overview-activity-scope': 'monitoring_7d' })
    ).toHaveLength(1);
    expect(treeText(renderer)).toContain('accounts.detail_overview_activity_empty_7d');
    expect(treeText(renderer)).not.toContain('accounts.detail_overview_activity_scope_recent');
  });

  it('uses the filtered overview summary when one credential has split account stats', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (analyticsRequest.include?.events_page) {
          return makeEventsResponse(makeAnalyticsEvent({}));
        }
        return {
          generated_at_ms: 1,
          granularity: 'day',
          summary: {
            total_calls: 15,
            success_calls: 12,
            failure_calls: 3,
            success_rate: 0.8,
            input_tokens: 1_000,
            output_tokens: 300,
            total_tokens: 1_500,
            total_cost: 0.75,
          },
          account_stats: [
            {
              id: 'old-label',
              account_snapshot: 'old@example.com',
              auth_label_snapshot: 'old@example.com',
              auth_provider_snapshot: 'codex',
              auth_indices: ['auth-1'],
              sources: ['codex.json'],
              calls: 6,
              success_rate: 0.5,
              input_tokens: 100,
              output_tokens: 20,
              cost: 0.1,
              last_seen_ms: 1_700_000_000_100,
            },
            {
              id: 'current-label',
              account_snapshot: 'codex@example.com',
              auth_label_snapshot: 'codex@example.com',
              auth_provider_snapshot: 'codex',
              auth_indices: ['auth-1'],
              sources: ['codex.json'],
              calls: 9,
              success_rate: 1,
              input_tokens: 200,
              output_tokens: 30,
              cost: 0.2,
              last_seen_ms: 1_700_000_000_900,
            },
          ],
          timeline: [],
        };
      }
    );
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    expect(
      readText(renderer.root.findByProps({ 'data-overview-metric-key': 'requests' }))
    ).toContain('15');
    expect(readText(renderer.root.findByProps({ 'data-overview-metric-key': 'tokens' }))).toContain(
      '1.5K'
    );
    expect(readText(renderer.root.findByProps({ 'data-overview-metric-key': 'cost' }))).toContain(
      '$0.75'
    );
  });

  it('reuses loaded overview and diagnostic analytics until the user refreshes', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const renderer = await renderAccountsPage();
    mocks.getAnalytics.mockClear();

    const countAnalyticsRequests = () => {
      const requests = mocks.getAnalytics.mock.calls.map(
        (call) => call[2] as AnalyticsRequestForTest
      );
      return {
        overview: requests.filter((request) => !request.include?.events_page).length,
        diagnostics: requests.filter((request) => request.include?.events_page).length,
      };
    };

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();
    expect(countAnalyticsRequests()).toEqual({ overview: 1, diagnostics: 0 });

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });
    await flushPromises();
    expect(countAnalyticsRequests()).toEqual({ overview: 1, diagnostics: 1 });

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_overview').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });
    await flushPromises();
    expect(countAnalyticsRequests()).toEqual({ overview: 1, diagnostics: 1 });

    await act(async () => {
      renderer.root.findByType(AccountDiagnosticsTab).props.onRefreshEvents();
    });
    await flushPromises();
    expect(countAnalyticsRequests()).toEqual({ overview: 1, diagnostics: 2 });
  });

  it('ignores stale overview activity responses after switching rows', async () => {
    mocks.files = [
      makeCodexFile('codex-a.json', 'auth-a', 'first@example.com'),
      makeCodexFile('codex-b.json', 'auth-b', 'second@example.com'),
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };

    const firstActivity = createDeferred<AnalyticsResponseForTest>();
    const secondActivity = createDeferred<AnalyticsResponseForTest>();
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        const fileName = analyticsRequest.filters?.auth_files?.[0];
        if (fileName === 'codex-a.json') return firstActivity.promise;
        if (fileName === 'codex-b.json') return secondActivity.promise;
        return makeEmptyAnalyticsResponse();
      }
    );

    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex-a.json').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      findDetailButtonByName(renderer, 'codex-b.json').props.onClick();
      await Promise.resolve();
    });

    await act(async () => {
      secondActivity.resolve({
        generated_at_ms: 2,
        granularity: 'day',
        account_stats: [
          {
            id: 'codex-b-overview',
            account_snapshot: 'second@example.com',
            auth_label_snapshot: 'second@example.com',
            auth_provider_snapshot: 'codex',
            auth_indices: ['auth-b'],
            sources: ['codex-b.json'],
            calls: 22,
            success_rate: 1,
            input_tokens: 220,
            output_tokens: 22,
            cost: 0.22,
            last_seen_ms: 1_700_000_000_022,
          },
        ],
        timeline: [],
      });
      await Promise.resolve();
    });

    expect(
      readText(renderer.root.findByProps({ 'data-overview-metric-key': 'requests' }))
    ).toContain('22');

    await act(async () => {
      firstActivity.resolve({
        generated_at_ms: 1,
        granularity: 'day',
        account_stats: [
          {
            id: 'codex-a-overview',
            account_snapshot: 'first@example.com',
            auth_label_snapshot: 'first@example.com',
            auth_provider_snapshot: 'codex',
            auth_indices: ['auth-a'],
            sources: ['codex-a.json'],
            calls: 11,
            success_rate: 1,
            input_tokens: 110,
            output_tokens: 11,
            cost: 0.11,
            last_seen_ms: 1_700_000_000_011,
          },
        ],
        timeline: [],
      });
      await Promise.resolve();
    });

    const requestsMetric = renderer.root.findByProps({
      'data-overview-metric-key': 'requests',
    });
    expect(readText(requestsMetric)).toContain('22');
    expect(readText(requestsMetric)).not.toContain('11');
  });

  it('reloads overview analytics after an in-flight request is invalidated by closing the drawer', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const firstActivity = createDeferred<AnalyticsResponseForTest>();
    let overviewRequestCount = 0;
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (analyticsRequest.include?.events_page) {
          return makeEventsResponse(makeAnalyticsEvent({}));
        }
        overviewRequestCount += 1;
        if (overviewRequestCount === 1) return firstActivity.promise;
        return {
          generated_at_ms: 2,
          granularity: 'day',
          account_stats: [
            {
              id: 'codex-reloaded',
              account_snapshot: 'codex@example.com',
              auth_label_snapshot: 'codex@example.com',
              auth_provider_snapshot: 'codex',
              auth_indices: ['auth-1'],
              sources: ['codex.json'],
              calls: 33,
              success_rate: 1,
              input_tokens: 330,
              output_tokens: 33,
              cost: 0.33,
              last_seen_ms: 1_700_000_000_033,
            },
          ],
          timeline: [],
        };
      }
    );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.root.findByType(Drawer).props.onClose();
    });
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();

    expect(overviewRequestCount).toBe(2);
    expect(
      readText(renderer.root.findByProps({ 'data-overview-metric-key': 'requests' }))
    ).toContain('33');

    firstActivity.resolve({
      generated_at_ms: 1,
      granularity: 'day',
      account_stats: [],
      timeline: [],
    });
    await flushPromises();
    expect(
      readText(renderer.root.findByProps({ 'data-overview-metric-key': 'requests' }))
    ).toContain('33');
  });

  it('keeps the row quota refresh isolated from Manager history', async () => {
    mocks.files = [makeCodexFile('codex-row.json', 'auth-row', 'row@example.com')];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const quotaFetch = vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());

    const renderer = await renderAccountsPage();
    await flushPromises();
    mocks.getAccountHistory.mockClear();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        'codex-row.json\u0000auth-row',
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(quotaFetch).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountHistory).not.toHaveBeenCalled();
  });

  it('allows different credential quota refreshes to run concurrently', async () => {
    const first = makeCodexFile('codex-first.json', 'auth-first', 'first@example.com');
    const second = makeCodexFile('codex-second.json', 'auth-second', 'second@example.com');
    mocks.files = [first, second];
    const firstQuota = createDeferred<CodexQuotaData>();
    const secondQuota = createDeferred<CodexQuotaData>();
    const quotaFetch = vi
      .spyOn(CODEX_CONFIG, 'fetchQuota')
      .mockReturnValueOnce(firstQuota.promise)
      .mockReturnValueOnce(secondQuota.promise);
    const renderer = await renderAccountsPage();

    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(first),
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(first),
        'accounts.refresh_quota'
      ).props.onClick();
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(second),
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
    });

    expect(quotaFetch).toHaveBeenCalledTimes(2);
    expect(
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(first),
        'accounts.refresh_quota'
      ).props.disabled
    ).toBe(true);
    expect(
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(second),
        'accounts.refresh_quota'
      ).props.disabled
    ).toBe(true);
    expect(
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(first),
        'accounts.refresh_quota'
      ).findAllByType(IconRefreshCw)
    ).toHaveLength(0);
    expect(
      findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(second),
        'accounts.refresh_quota'
      ).findAllByType(IconRefreshCw)
    ).toHaveLength(0);

    firstQuota.resolve(makeCodexQuotaData());
    secondQuota.resolve(makeCodexQuotaData());
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('allows a disabled credential to request its latest quota', async () => {
    const file = {
      ...makeCodexFile('codex-disabled.json', 'auth-disabled', 'disabled@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    const quotaFetch = vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());

    const renderer = await renderAccountsPage();
    const refreshButton = findAccountCardButtonByAriaLabel(
      renderer,
      getAuthFileSelectionKey(file),
      'accounts.refresh_quota'
    );
    expect(refreshButton.props.disabled).toBe(false);

    await act(async () => {
      await refreshButton.props.onClick();
    });

    expect(quotaFetch).toHaveBeenCalledTimes(1);
    expect(quotaFetch).toHaveBeenCalledWith(file, expect.anything(), expect.anything());
  });

  it('shows an action-level success notification for a single quota refresh', async () => {
    const file = mocks.files[0];
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      ).props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_success:codex@example.com',
      'success'
    );
  });

  it('uses a warning notification while retaining a successful rate-limited quota refresh', async () => {
    const file = {
      name: 'xai-partial.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-partial-1',
      account: 'xai-partial@example.com',
    } as AuthFileItem;
    mocks.files = [file];
    vi.spyOn(XAI_CONFIG, 'fetchQuota').mockResolvedValue({
      periodType: 'weekly',
      usagePercent: 10,
      productUsage: [],
      monthlyLimitCents: 10_000,
      usedCents: 1_000,
      includedUsedCents: 1_000,
      onDemandCapCents: 0,
      onDemandUsedCents: 0,
      onDemandUsedPercent: 0,
      usedPercent: 10,
      rateLimited: true,
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      ).props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_partial_rate_limited:xai-partial@example.com',
      'warning'
    );
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      'accounts.quota_refresh_success:xai-partial@example.com',
      'success'
    );
  });

  it('masks the account name in a single quota success notification', async () => {
    mocks.location = { pathname: '/accounts', search: '?display=masked' };
    const file = mocks.files[0];
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      ).props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_success:cod***@example.com',
      'success'
    );
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      'accounts.quota_refresh_success:codex@example.com',
      'success'
    );
  });

  it('keeps the provider error in a single quota refresh notification', async () => {
    const file = mocks.files[0];
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockRejectedValue(new Error('401 Unauthorized'));
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      ).props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_failed:codex@example.com:401 Unauthorized',
      'error'
    );
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      expect.stringContaining('0 / 1'),
      expect.anything()
    );
  });

  it('masks the account name in a single quota failure notification', async () => {
    mocks.location = { pathname: '/accounts', search: '?display=masked' };
    const file = mocks.files[0];
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockRejectedValue(new Error('401 Unauthorized'));
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      ).props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_failed:cod***@example.com:401 Unauthorized',
      'error'
    );
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      'accounts.quota_refresh_failed:codex@example.com:401 Unauthorized',
      'error'
    );
  });

  it('shows a success notification for an explicit history refresh', async () => {
    const file = {
      ...makeCodexFile(
        'generic-history-success.json',
        'auth-history-success',
        'history@example.com'
      ),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([]));

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    mocks.showNotification.mockClear();
    mocks.getAccountHistory.mockClear();
    mocks.getAccountHistory.mockResolvedValueOnce(makeAccountHistoryResponse([]));
    expect(mocks.showNotification).not.toHaveBeenCalled();

    await act(async () => {
      await renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.history_refresh_success',
      'success'
    );
  });

  it('shows the provider error for an explicit history refresh failure', async () => {
    const file = {
      ...makeCodexFile(
        'generic-history-failure.json',
        'auth-history-failure',
        'history@example.com'
      ),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([{
      row_key: getAuthFileSelectionKey(file), account_key: 'history@example.com', matched: true,
      total_requests: 1, success_calls: 1, failure_calls: 0, total_tokens: 100, total_cost: 0.1,
      success_rate: 1, first_seen_ms: 1, last_seen_ms: 2, sync_status: 'ready',
      latest_request: { timestamp_ms: 2, failed: false },
      recent_requests: [{ timestamp_ms: 2, failed: false }],
    }]));

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    mocks.showNotification.mockClear();
    mocks.getAccountHistory.mockClear();
    expect(renderer.root.findAllByProps({ 'data-request-status': 'success' })).toHaveLength(1);
    mocks.getAccountHistory.mockRejectedValueOnce(new Error('503 Service Unavailable'));

    await act(async () => {
      await renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.history_refresh_failed:503 Service Unavailable',
      'error'
    );
    expect(renderer.root.findAllByProps({ 'data-request-status': 'success' })).toHaveLength(1);
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      'accounts.history_refresh_success',
      'success'
    );
  });

  it('uses a warning summary and first error for a partially failed quota batch', async () => {
    const first = makeCodexFile('first.json', 'auth-first', 'first@example.com');
    const second = makeCodexFile('second.json', 'auth-second', 'second@example.com');
    mocks.files = [first, second];
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockResolvedValueOnce(makeCodexQuotaData())
      .mockRejectedValueOnce(new Error('401 Unauthorized'));
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_result_with_error:1:2:401 Unauthorized',
      'warning'
    );
  });

  it('uses an error summary when every quota refresh in a batch fails', async () => {
    const first = makeCodexFile('first.json', 'auth-first', 'first@example.com');
    const second = makeCodexFile('second.json', 'auth-second', 'second@example.com');
    mocks.files = [first, second];
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockRejectedValueOnce(new Error('401 Unauthorized'))
      .mockRejectedValueOnce(new Error('503 Service Unavailable'));
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
    });

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_result_with_error:0:2:401 Unauthorized',
      'error'
    );
  });

  it('clears stale single-account history when the refresh response cannot be correlated', async () => {
    mocks.files = [
      {
        ...makeCodexFile('stale.json', 'auth-stale', 'stale@example.com'),
        type: 'generic',
        provider: 'generic',
      } as AuthFileItem,
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory
      .mockResolvedValueOnce(
        makeAccountHistoryResponse([
          {
            row_key: 'stale.json\u0000auth-stale',
            account_key: 'opaque-stale',
            matched: true,
            total_requests: 777,
            success_calls: 700,
            failure_calls: 77,
            total_tokens: 123456,
            total_cost: 7.77,
            success_rate: 0.9,
            first_seen_ms: 1,
            last_seen_ms: 2,
            sync_status: 'ready',
          },
        ])
      )
      .mockResolvedValueOnce(
        makeAccountHistoryResponse([
          {
            row_key: 'unexpected-row',
            account_key: 'opaque-unexpected',
            matched: true,
            total_requests: 999,
            success_calls: 999,
            failure_calls: 0,
            total_tokens: 999999,
            total_cost: 9.99,
            success_rate: 1,
            first_seen_ms: 1,
            last_seen_ms: 2,
            sync_status: 'ready',
          },
        ])
      );

    const renderer = await renderAccountsPage();
    await flushPromises();

    await act(async () => {
      findDetailButtonByName(renderer, 'stale.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).toContain('777');

    await act(async () => {
      await renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
    });
    await flushPromises();

    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).not.toContain('777');
    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).not.toContain('999');
  });

  it('keeps a newer targeted history result when an older page request finishes later', async () => {
    const firstFile = {
      ...makeCodexFile('generic-a.json', 'auth-a', 'a@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    const secondFile = {
      ...makeCodexFile('generic-b.json', 'auth-b', 'b@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    mocks.files = [firstFile, secondFile];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const pageHistory = createDeferred<AccountHistoryResponseForTest>();
    mocks.getAccountHistory
      .mockImplementationOnce(() => pageHistory.promise)
      .mockResolvedValueOnce(
        makeAccountHistoryResponse([
          {
            row_key: 'generic-a.json\u0000auth-a',
            account_key: 'generic-a',
            matched: true,
            total_requests: 777,
            success_calls: 700,
            failure_calls: 77,
            total_tokens: 7_777,
            total_cost: 7.77,
            success_rate: 0.9,
            first_seen_ms: 1,
            last_seen_ms: 2,
            sync_status: 'ready',
          },
        ])
      );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'generic-a.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    await act(async () => {
      await renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
    });
    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).toContain('777');

    pageHistory.resolve(
      makeAccountHistoryResponse([
        {
          row_key: 'generic-a.json\u0000auth-a',
          account_key: 'generic-a',
          matched: true,
          total_requests: 111,
          success_calls: 100,
          failure_calls: 11,
          total_tokens: 1_111,
          total_cost: 1.11,
          success_rate: 0.9,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'ready',
        },
        {
          row_key: 'generic-b.json\u0000auth-b',
          account_key: 'generic-b',
          matched: true,
          total_requests: 222,
          success_calls: 200,
          failure_calls: 22,
          total_tokens: 2_222,
          total_cost: 2.22,
          success_rate: 0.9,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'ready',
        },
      ])
    );
    await flushPromises();

    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).toContain(
      '777'
    );
    expect(
      readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))
    ).not.toContain('111');

    await act(async () => {
      findDetailButtonByName(renderer, 'generic-b.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();
    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).toContain('222');
  });

  it('ignores a targeted history result after the account is removed and recreated', async () => {
    const file = {
      ...makeCodexFile('generic-recreated.json', 'auth-recreated', 'recreated@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    const stableFile = {
      ...makeCodexFile('generic-stable.json', 'auth-stable', 'stable@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    const rowKey = 'generic-recreated.json\u0000auth-recreated';
    mocks.files = [file, stableFile];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([]));

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    const staleHistory = createDeferred<AccountHistoryResponseForTest>();
    const currentHistory = createDeferred<AccountHistoryResponseForTest>();
    mocks.getAccountHistory.mockClear();
    mocks.getAccountHistory
      .mockImplementationOnce(() => staleHistory.promise)
      .mockResolvedValueOnce(makeAccountHistoryResponse([]))
      .mockImplementationOnce(() => currentHistory.promise);

    mocks.showNotification.mockClear();
    await act(async () => {
      void renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
      await Promise.resolve();
    });
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);

    mocks.files = [stableFile];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    mocks.files = [{ ...file }, stableFile];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(3);

    staleHistory.resolve(
      makeAccountHistoryResponse([
        {
          row_key: rowKey,
          account_key: 'stale-recreated-account',
          matched: true,
          total_requests: 777,
          success_calls: 0,
          failure_calls: 777,
          total_tokens: 7_777,
          total_cost: 7.77,
          success_rate: 0,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'ready',
          latest_request: {
            timestamp_ms: 2,
            failed: true,
            fail_status_code: 401,
            fail_summary: 'stale unauthorized',
          },
        },
      ])
    );
    await flushPromises();

    expect(
      mocks.showNotification.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' && message.startsWith('accounts.history_refresh_')
      )
    ).toHaveLength(0);
    const recreatedCardText = readText(findAccountCardByKey(renderer, rowKey));
    expect(recreatedCardText).not.toContain('777');
    expect(recreatedCardText).not.toContain('accounts.health_reauth');
    expect(recreatedCardText).not.toContain('stale unauthorized');

    currentHistory.resolve(makeAccountHistoryResponse([]));
    await flushPromises();
  });

  it('ignores a targeted history failure after the account is removed and recreated', async () => {
    const file = {
      ...makeCodexFile('generic-recreated.json', 'auth-recreated', 'recreated@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    const stableFile = {
      ...makeCodexFile('generic-stable.json', 'auth-stable', 'stable@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    const rowKey = 'generic-recreated.json\u0000auth-recreated';
    mocks.files = [file, stableFile];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(makeAccountHistoryResponse([]));

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    const staleHistory = createDeferred<AccountHistoryResponseForTest>();
    const currentHistory = createDeferred<AccountHistoryResponseForTest>();
    mocks.getAccountHistory.mockClear();
    mocks.getAccountHistory
      .mockImplementationOnce(() => staleHistory.promise)
      .mockResolvedValueOnce(makeAccountHistoryResponse([]))
      .mockImplementationOnce(() => currentHistory.promise);

    mocks.showNotification.mockClear();
    await act(async () => {
      void renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
      await Promise.resolve();
    });

    mocks.files = [stableFile];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    mocks.files = [{ ...file }, stableFile];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(3);

    staleHistory.reject(new Error('stale history offline'));
    await flushPromises();

    expect(
      mocks.showNotification.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' && message.startsWith('accounts.history_refresh_')
      )
    ).toHaveLength(0);
    const recreatedCardText = readText(findAccountCardByKey(renderer, rowKey));
    expect(recreatedCardText).not.toContain('accounts.history_unavailable');
    expect(recreatedCardText).not.toContain('accounts.history_recent_fallback');
    expect(recreatedCardText).not.toContain('stale history offline');

    currentHistory.resolve(makeAccountHistoryResponse([]));
    await flushPromises();
  });

  it('does not let an older page history failure mark a newer targeted result unavailable', async () => {
    const firstFile = {
      ...makeCodexFile('generic-a.json', 'auth-a', 'a@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    const secondFile = {
      ...makeCodexFile('generic-b.json', 'auth-b', 'b@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    mocks.files = [firstFile, secondFile];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const pageHistory = createDeferred<AccountHistoryResponseForTest>();
    mocks.getAccountHistory
      .mockImplementationOnce(() => pageHistory.promise)
      .mockResolvedValueOnce(
        makeAccountHistoryResponse([
          {
            row_key: 'generic-a.json\u0000auth-a',
            account_key: 'generic-a',
            matched: true,
            total_requests: 777,
            success_calls: 700,
            failure_calls: 77,
            total_tokens: 7_777,
            total_cost: 7.77,
            success_rate: 0.9,
            first_seen_ms: 1,
            last_seen_ms: 2,
            sync_status: 'ready',
          },
        ])
      );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'generic-a.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    await act(async () => {
      await renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
    });
    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).toContain('777');

    pageHistory.reject(new Error('page history offline'));
    await flushPromises();

    expect(readText(renderer.root.findByProps({ 'data-account-quota-metrics': 'true' }))).toContain('777');
  });

  it('cancels a manual history refresh across capability changes without blocking the next refresh', async () => {
    const file = {
      ...makeCodexFile('generic-history.json', 'auth-history', 'history@example.com'),
      type: 'generic',
      provider: 'generic',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      findDetailButtonByName(renderer, 'generic-history.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    const previousRefresh = createDeferred<AccountHistoryResponseForTest>();
    const nextRefresh = createDeferred<AccountHistoryResponseForTest>();
    let refreshCall = 0;
    mocks.showNotification.mockClear();
    mocks.getAccountHistory.mockClear();
    mocks.getAccountHistory.mockImplementation(() => {
      refreshCall += 1;
      if (refreshCall === 1) return previousRefresh.promise;
      if (refreshCall === 3) return nextRefresh.promise;
      return Promise.resolve(makeAccountHistoryResponse([]));
    });

    await act(async () => {
      renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
      await Promise.resolve();
    });

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);
    const previousSignal = mocks.getAccountHistory.mock.calls[0]?.[3] as AbortSignal | undefined;
    expect(previousSignal?.aborted).toBe(false);
    expect(renderer.root.findByType(AccountQuotaTab).props.historyRefreshing).toBe(true);

    mocks.panelFeatureAvailability = {
      ...mocks.panelFeatureAvailability,
      checking: true,
    };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });

    expect(previousSignal?.aborted).toBe(true);
    expect(renderer.root.findByType(AccountQuotaTab).props.historyRefreshing).toBe(false);

    mocks.panelFeatureAvailability = {
      ...mocks.panelFeatureAvailability,
      checking: false,
    };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(2);

    await act(async () => {
      renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
      await Promise.resolve();
    });

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(3);
    expect(renderer.root.findByType(AccountQuotaTab).props.historyRefreshing).toBe(true);

    previousRefresh.resolve(makeAccountHistoryResponse([]));
    await flushPromises();
    expect(renderer.root.findByType(AccountQuotaTab).props.historyRefreshing).toBe(true);
    expect(
      mocks.showNotification.mock.calls.filter(
        ([message]) =>
          typeof message === 'string' && message.startsWith('accounts.history_refresh_')
      )
    ).toHaveLength(0);

    nextRefresh.resolve(makeAccountHistoryResponse([]));
    await flushPromises();
    expect(renderer.root.findByType(AccountQuotaTab).props.historyRefreshing).toBe(false);
  });

  it('refreshes only the visible page and ignores a repeated batch trigger', async () => {
    mocks.files = Array.from({ length: 11 }, (_, index) =>
      makeCodexFile(
        `codex-page-${String(index + 1).padStart(2, '0')}.json`,
        `auth-page-${index + 1}`,
        `page-${index + 1}@example.com`
      )
    );
    const quotaResult = createDeferred<CodexQuotaData>();
    const quotaFetch = vi
      .spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockImplementation(() => quotaResult.promise);
    const renderer = await renderAccountsPage();
    const visibleNames = renderer.root
      .findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
      .map((node) => String(node.props['data-account-card']).split('\u0000')[0])
      .sort();
    expect(visibleNames).toHaveLength(10);

    const refreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
    let firstRefresh!: Promise<void>;
    let repeatedRefresh!: Promise<void>;
    await act(async () => {
      firstRefresh = refreshButton.props.onClick();
      repeatedRefresh = refreshButton.props.onClick();
      await Promise.resolve();
    });

    expect(quotaFetch).toHaveBeenCalledTimes(1);
    quotaResult.resolve(makeCodexQuotaData());
    await act(async () => {
      await Promise.all([firstRefresh, repeatedRefresh]);
    });

    expect(quotaFetch).toHaveBeenCalledTimes(10);
    expect(quotaFetch.mock.calls.map(([file]) => file.name).sort()).toEqual(visibleNames);
  });

  it('isolates overlapping quota refresh batches when the CPA connection changes', async () => {
    const firstFile = makeCodexFile('codex-a.json', 'auth-a', 'a@example.com');
    mocks.files = [firstFile];
    const firstQuota = createDeferred<CodexQuotaData>();
    const secondQuota = createDeferred<CodexQuotaData>();
    const quotaFetch = vi
      .spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockReturnValueOnce(firstQuota.promise)
      .mockReturnValueOnce(secondQuota.promise);
    const renderer = await renderAccountsPage();
    let firstRefresh!: Promise<void>;
    let secondRefresh!: Promise<void>;

    await act(async () => {
      firstRefresh = findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      await Promise.resolve();
    });
    expect(quotaFetch).toHaveBeenNthCalledWith(
      1,
      firstFile,
      expect.any(Function),
      expect.objectContaining({ apiBase: 'http://cpa-a.local:8317' })
    );

    const secondFile = makeCodexFile('codex-b.json', 'auth-b', 'b@example.com');
    mocks.files = [secondFile];
    mocks.apiBase = 'http://cpa-b.local:8317';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    expect(findButtonByText(renderer, 'accounts.refresh_quota').props.loading).toBe(false);

    await act(async () => {
      secondRefresh = findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      await Promise.resolve();
    });
    expect(quotaFetch).toHaveBeenNthCalledWith(
      2,
      secondFile,
      expect.any(Function),
      expect.objectContaining({ apiBase: 'http://cpa-b.local:8317' })
    );
    expect(findButtonByText(renderer, 'accounts.refresh_quota').props.loading).toBe(true);

    await act(async () => {
      firstQuota.resolve(makeCodexQuotaData());
      await firstRefresh;
    });
    expect(findButtonByText(renderer, 'accounts.refresh_quota').props.loading).toBe(true);
    expect(mocks.showNotification).not.toHaveBeenCalled();

    await act(async () => {
      secondQuota.resolve(makeCodexQuotaData());
      await secondRefresh;
    });
    expect(findButtonByText(renderer, 'accounts.refresh_quota').props.loading).toBe(false);
    expect(mocks.showNotification).toHaveBeenCalledTimes(1);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'accounts.quota_refresh_success:b@example.com',
      'success'
    );
  });

  it('uses a healthy manual quota refresh to clear older inspection and operational evidence', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const staleServerEvidenceAtMs = Date.now() + 5 * 60_000;
    Object.assign(file, {
      statusMessage: 'token_expired',
      errorStatus: 401,
      statusCode: 401,
      updatedAtMs: Date.now() - 60_000,
    });
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      {
        authFileName: file.name,
        authIndex: String(file.authIndex ?? ''),
        disabledAtMs: staleServerEvidenceAtMs,
        recoverAtMs: staleServerEvidenceAtMs + 10_000,
      },
    ]);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [
        {
          id: 1,
          actionType: 'disable',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'old credential evidence',
          firstSeenAtMs: staleServerEvidenceAtMs,
          lastSeenAtMs: staleServerEvidenceAtMs,
          hitCount: 1,
          createdAtMs: staleServerEvidenceAtMs,
          updatedAtMs: staleServerEvidenceAtMs,
        },
      ],
    });
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue({
      ...makeCodexQuotaData(),
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 30,
          resetLabel: 'next week',
          resetAtMs: 20_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 604_800,
        },
      ],
    });
    const renderer = await renderAccountsPage();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          staleServerEvidenceAtMs
        )
      );
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await flushPromises();
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(1);

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.refresh_quota'
      ).props.onClick();
    });
    await flushPromises();

    const cardText = getAccountCardText(renderer, selectionKey);
    expect(cardText).toContain('accounts.health_available');
    expect(cardText).not.toContain('accounts.health_reauth');
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(0);
    expect(treeText(renderer)).not.toContain('accounts.detail_overview_basis_cooldown');
  });

  it('uses an exhausted manual quota refresh to clear reauth evidence and preserve quota cooldown', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const staleServerEvidenceAtMs = Date.now() + 5 * 60_000;
    Object.assign(file, {
      statusMessage: 'token_expired',
      errorStatus: 401,
      statusCode: 401,
      updatedAtMs: Date.now() - 60_000,
    });
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    const cooldown = {
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      disabledAtMs: staleServerEvidenceAtMs,
      recoverAtMs: staleServerEvidenceAtMs + 10_000,
    };
    mocks.getActiveQuotaCooldowns.mockResolvedValue([cooldown]);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [
        {
          id: 1,
          actionType: 'reauth',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'old credential evidence',
          firstSeenAtMs: staleServerEvidenceAtMs,
          lastSeenAtMs: staleServerEvidenceAtMs,
          hitCount: 1,
          createdAtMs: staleServerEvidenceAtMs,
          updatedAtMs: staleServerEvidenceAtMs,
        },
        {
          id: 2,
          actionType: 'disable',
          status: 'pending',
          provider: 'codex',
          authFileName: file.name,
          authIndex: String(file.authIndex ?? ''),
          reason: 'quota remains exhausted',
          firstSeenAtMs: staleServerEvidenceAtMs,
          lastSeenAtMs: staleServerEvidenceAtMs,
          hitCount: 1,
          createdAtMs: staleServerEvidenceAtMs,
          updatedAtMs: staleServerEvidenceAtMs,
        },
      ],
    });
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue({
      ...makeCodexQuotaData(),
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 100,
          resetLabel: 'next week',
          resetAtMs: 20_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 604_800,
        },
      ],
    });
    const renderer = await renderAccountsPage();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(
        makeInspectionSnapshot(
          [file],
          [
            {
              action: 'reauth',
              actionStatus: 'pending',
              statusCode: 401,
              usedPercent: undefined,
            },
          ],
          staleServerEvidenceAtMs
        )
      );
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });

    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_reauth');

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.refresh_quota'
      ).props.onClick();
    });
    await flushPromises();

    const cardText = getAccountCardText(renderer, selectionKey);
    expect(cardText).toContain('accounts.health_weekly_cooldown');
    expect(cardText).not.toContain('accounts.health_available');
    expect(cardText).not.toContain('accounts.health_reauth');

    await act(async () => {
      findDetailButtonByName(renderer, file.name).props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    const quotaDetailView = renderer.root.findByType(AccountQuotaTab).props.detailView;
    expect(quotaDetailView.quota.statusLabelKey).toBe('accounts.quota_status_exhausted');
    expect(quotaDetailView.quota.windows).toEqual(
      expect.arrayContaining([expect.objectContaining({ usedPercent: 100 })])
    );
    expect(quotaDetailView.quota.cooldown).toEqual(cooldown);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });
    expect(
      renderer.root.findByType(AccountDiagnosticsTab).props.detailView.strategy.actionCandidates
    ).toEqual([expect.objectContaining({ actionType: 'disable' })]);
  });

  it('uses action-domain timestamps when an exhausted refresh supersedes authentication evidence', async () => {
    const file = mocks.files[0];
    const selectionKey = getAuthFileSelectionKey(file);
    const now = Date.now();
    const oldReauthAtMs = now + 5 * 60_000;
    const newReauthAtMs = now + 7 * 60_000;
    const disableAtMs = now + 10 * 60_000;
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=diagnostics`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    const makeCandidate = (id: number, actionType: 'reauth' | 'disable', observedAtMs: number) => ({
      id,
      actionType,
      status: 'pending',
      provider: 'codex',
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      reason: `${actionType}-${id}`,
      firstSeenAtMs: observedAtMs,
      lastSeenAtMs: observedAtMs,
      hitCount: 1,
      createdAtMs: observedAtMs,
      updatedAtMs: observedAtMs,
    });
    const disableCandidate = makeCandidate(6, 'disable', disableAtMs);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [makeCandidate(5, 'reauth', oldReauthAtMs), disableCandidate],
    });
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue({
      ...makeCodexQuotaData(),
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 100,
          resetLabel: 'next week',
          resetAtMs: 20_000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 604_800,
        },
      ],
    });
    const renderer = await renderAccountsPage();
    await flushPromises();

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        selectionKey,
        'accounts.refresh_quota'
      ).props.onClick();
    });
    await flushPromises();

    const newReauthCandidate = makeCandidate(7, 'reauth', newReauthAtMs);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 2,
      items: [newReauthCandidate, disableCandidate],
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_health').props.onClick();
    });
    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });

    expect(
      renderer.root.findByType(AccountDiagnosticsTab).props.detailView.strategy.actionCandidates
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: newReauthCandidate.id, actionType: 'reauth' }),
        expect.objectContaining({ id: disableCandidate.id, actionType: 'disable' }),
      ])
    );
  });

  it('turns a manual quota 401 into a reauth state', async () => {
    const file = mocks.files[0];
    installCodexQuotaStoreMutationMock();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockRejectedValue(
      Object.assign(new Error('unauthorized'), { status: 401 })
    );
    const renderer = await renderAccountsPage();

    await act(async () => {
      await findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      ).props.onClick();
    });
    await flushPromises();

    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).toContain(
      'accounts.health_reauth'
    );
  });

  it('keeps the last successful quota visible while a manual refresh is pending or fails', async () => {
    const file = makeCodexFile('codex-preserved.json', 'auth-preserved', 'preserved@example.com');
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex-preserved.json%00auth-preserved&tab=quota',
    };
    const storeKey = getQuotaCredentialStoreKey(file);
    const previousQuota = {
      status: 'success' as const,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 25,
          resetLabel: 'later',
          resetAtMs: Date.now() + 60_000,
          resetAccuracy: 'exact' as const,
          limitWindowSeconds: 7 * 24 * 60 * 60,
        },
      ],
      quotaInventoryObserved: true,
      ...buildQuotaCredentialIdentity(file),
      fetchedAtMs: 1,
    };
    mocks.quotaState.codexQuota = { [storeKey]: previousQuota };
    const quotaResult = createDeferred<CodexQuotaData>();
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockImplementation(() => quotaResult.promise);
    const renderer = await renderAccountsPage();

    let refreshPromise!: Promise<void>;
    await act(async () => {
      refreshPromise = findAccountCardButtonByAriaLabel(
        renderer,
        'codex-preserved.json\u0000auth-preserved',
        'accounts.refresh_quota'
      ).props.onClick();
      await Promise.resolve();
    });

    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].usedPercent
    ).toBe(25);
    expect(readText(renderer.root.findByType(AccountQuotaTab))).toContain('75%');
    quotaResult.reject(new Error('provider unavailable'));
    await act(async () => {
      await refreshPromise;
    });

    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(1);
    const updater = mocks.quotaState.setCodexQuota.mock.calls[0]?.[0] as (
      current: Record<string, CodexQuotaState>
    ) => Record<string, CodexQuotaState>;
    const failedState = updater(mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[
      storeKey
    ];
    expect(failedState.status).toBe('error');
    expect(failedState.windows).toEqual(previousQuota.windows);
    mocks.quotaState.codexQuota = { [storeKey]: failedState };
    await act(async () => {
      renderer.update(<AccountsPage />);
    });
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].usedPercent
    ).toBe(25);
  });

  it('keeps the last successful Codex quota visible while a reset verification fails', async () => {
    const file = makeCodexFile('codex-reset.json', 'auth-reset', 'reset@example.com');
    mocks.files = [file];
    const storeKey = getQuotaCredentialStoreKey(file);
    const previousQuota = {
      status: 'success' as const,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 40,
          resetLabel: 'later',
          resetAtMs: Date.now() + 60_000,
          resetAccuracy: 'exact' as const,
          limitWindowSeconds: 7 * 24 * 60 * 60,
        },
      ],
      quotaInventoryObserved: true,
      rateLimitResetCreditsAvailableCount: 1,
      ...buildQuotaCredentialIdentity(file),
      fetchedAtMs: 1,
    };
    mocks.quotaState.codexQuota = { [storeKey]: previousQuota };
    const verifyResult = createDeferred<ApiCallResult>();
    mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
      if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
        return verifyResult.promise;
      }
      return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
    });
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex-reset.json').props.onClick();
    });
    await act(async () => {
      findDrawerMoreItem(renderer, 'reset-codex-quota').onClick();
    });

    expect(mocks.showConfirmation).not.toHaveBeenCalled();
    expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();
    verifyResult.reject(new Error('verify unavailable'));
    await flushPromises();

    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(1);
    const updater = mocks.quotaState.setCodexQuota.mock.calls[0]?.[0] as (
      current: Record<string, CodexQuotaState>
    ) => Record<string, CodexQuotaState>;
    const failedState = updater(mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[
      storeKey
    ];
    expect(failedState.status).toBe('success');
    expect(failedState.rateLimitResetCreditsError).toBe('verify unavailable');
    expect(failedState.windows).toEqual(previousQuota.windows);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_verify_failed:reset@example.com:verify unavailable',
      'error'
    );
  });

  it('keeps auth-file selection helpers in accounts selection mode', async () => {
    mocks.files = [
      makeCodexFile('codex-page.json', 'auth-1', 'page@example.com'),
      makeCodexFile('codex-filtered.json', 'auth-2', 'filtered@example.com'),
    ];
    const renderer = await renderAccountsPage();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.selection_mode_enter').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'auth_files.batch_select_page').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'auth_files.batch_select_filtered').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'auth_files.batch_invert_page').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'auth_files.batch_deselect').props.onClick();
    });

    expect(mocks.selectAllVisible).toHaveBeenCalledTimes(2);
    expect(
      mocks.selectAllVisible.mock.calls[0][0].map((item: AuthFileItem) => item.name).sort()
    ).toEqual(['codex-filtered.json', 'codex-page.json']);
    expect(
      mocks.selectAllVisible.mock.calls[1][0].map((item: AuthFileItem) => item.name).sort()
    ).toEqual(['codex-filtered.json', 'codex-page.json']);
    expect(mocks.invertVisibleSelection).toHaveBeenCalledTimes(1);
    expect(mocks.deselectAll).toHaveBeenCalledTimes(1);
  });

  it('keeps loaded history visible during a checking-only monitoring transition', async () => {
    const file = makeCodexFile('checking-history.json', 'auth-checking', 'checking@example.com');
    const rowKey = getAuthFileSelectionKey(file);
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([{
        row_key: rowKey,
        account_key: 'checking@example.com',
        matched: true,
        total_requests: 100,
        success_calls: 99,
        failure_calls: 1,
        total_tokens: 12_000,
        total_cost: 12.34,
        success_rate: 0.99,
        first_seen_ms: 1,
        last_seen_ms: 2,
        sync_status: 'ready',
      }])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('$12.34');

    mocks.panelFeatureAvailability = { ...mocks.panelFeatureAvailability, checking: true };
    await act(async () => {
      renderer.update(<AccountsPage />);
    });
    expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('$12.34');
  });

  it('does not retain old historical usage when an account changes behind the same row key', async () => {
    const original = makeCodexFile('history-replaced.json', 'auth-same', 'old@example.com');
    const replacement = makeCodexFile(original.name, 'auth-same', 'new@example.com');
    const rowKey = getAuthFileSelectionKey(original);
    expect(getAuthFileSelectionKey(replacement)).toBe(rowKey);
    mocks.files = [original];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockImplementation(async (_base, _key, request) => {
      if ((request.accounts[0] as { account_snapshot?: string } | undefined)?.account_snapshot !== 'old@example.com') {
        throw new Error('history temporarily unavailable');
      }
      return makeAccountHistoryResponse([{
        row_key: rowKey,
        account_key: 'old@example.com',
        matched: true,
        total_requests: 100,
        success_calls: 100,
        failure_calls: 0,
        total_tokens: 12_000,
        total_cost: 12.34,
        success_rate: 1,
        first_seen_ms: 1,
        last_seen_ms: 2,
        sync_status: 'ready',
      }]);
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('$12.34');

    mocks.files = [replacement];
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    expect(readText(findAccountCardByKey(renderer, rowKey))).not.toContain('$12.34');
    await flushPromises();
    expect(mocks.getAccountHistory.mock.calls.some((call) =>
      (call[2]?.accounts[0] as { account_snapshot?: string } | undefined)?.account_snapshot === 'new@example.com'
    )).toBe(true);
    expect(readText(findAccountCardByKey(renderer, rowKey))).not.toContain('$12.34');
  });

  it('renders account history from rollup data instead of monitoring account stats or auth-file health', async () => {
    mocks.files = [
      {
        ...makeCodexFile('healthy.json', 'auth-1', 'healthy@example.com'),
        success: 87,
        failed: 3,
        recent_requests: [{ success: 128, failed: 0 }],
      },
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockResolvedValue({
      generated_at_ms: 1,
      granularity: 'day',
      account_stats: [
        {
          id: 'healthy-monitoring',
          account_snapshot: 'healthy@example.com',
          auth_label_snapshot: 'healthy@example.com',
          auth_provider_snapshot: 'codex',
          auth_indices: ['auth-1'],
          sources: ['healthy.json'],
          calls: 999,
          success_rate: 0.01,
          input_tokens: 0,
          output_tokens: 0,
          cost: 0,
          last_seen_ms: 1,
        },
      ],
      timeline: [],
    });
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'healthy.json\u0000auth-1',
          account_key: 'healthy@example.com',
          matched: true,
          total_requests: 1_234_567,
          success_calls: 1_218_000,
          failure_calls: 16_567,
          total_tokens: 1_000_190_000,
          total_cost: 12_345.67,
          success_rate: 0.98321,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();
    const cardText = getAccountListItemTexts(renderer).join('\n');

    expect(mocks.getAccountHistory).toHaveBeenCalledWith(
      'http://manager.local:18317',
      'manager-key',
      {
        accounts: [
          {
            row_key: 'healthy.json\u0000auth-1',
            account_snapshot: 'healthy@example.com',
            auth_label_snapshot: undefined,
            auth_file_snapshot: 'healthy.json',
            auth_provider_snapshot: 'codex',
            auth_project_id_snapshot: undefined,
            auth_index: 'auth-1',
            source: 'healthy.json',
          },
        ],
      },
      expect.anything()
    );
    const accountHistoryRequest = mocks.getAccountHistory.mock.calls[0]?.[2];
    expect(accountHistoryRequest).not.toHaveProperty('catch_up');
    expect(cardText).not.toContain('stats.success 87');
    expect(cardText).not.toContain('stats.failure 3');
    expect(cardText).not.toContain('auth_files.health_status_label');
    expect(cardText).not.toContain('accounts.activity_success_failure');
    expect(cardText).not.toContain('999');

    await act(async () => {
      findDetailButtonByName(renderer, 'healthy.json').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    const quotaSummary = renderer.root.findByProps({
      'data-account-quota-usage-summary': 'true',
    });
    expect(
      quotaSummary.findAllByProps({ 'data-account-quota-metric-header': 'true' })
    ).toHaveLength(4);
    expect(quotaSummary.findAllByProps({ 'data-account-quota-metric-value': 'true' })).toHaveLength(
      4
    );
    const compactSummaryValues = quotaSummary
      .findAll(
        (node) => node.type === 'strong' && typeof node.props['aria-describedby'] === 'string'
      )
      .map((node) => readText(node));
    expect(compactSummaryValues).toEqual(expect.arrayContaining(['1.2M', '1.0B']));
    const summaryTooltips = quotaSummary
      .findAll((node) => node.props.role === 'tooltip')
      .map((node) => readText(node));
    expect(summaryTooltips).toEqual(
      expect.arrayContaining([
        'accounts.detail_total_requests1,234,567',
        'accounts.detail_total_tokens1,000,190,000',
      ])
    );
  });

  it('renders the latest real request from the existing account-history response without polling again', async () => {
    mocks.files = [makeCodexFile('latest.json', 'auth-latest', 'latest@example.com')];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'latest.json\u0000auth-latest',
          account_key: 'latest@example.com',
          matched: true,
          total_requests: 1,
          success_calls: 0,
          failure_calls: 1,
          total_tokens: 0,
          total_cost: 0,
          success_rate: 0,
          first_seen_ms: 1,
          last_seen_ms: 2,
          latest_request: {
            timestamp_ms: 1_700_000_000_000,
            failed: true,
            fail_status_code: 429,
            fail_summary: 'rate limit exceeded',
            header_error_kind: 'rate_limit',
            header_error_code: 'quota_exceeded',
          },
          recent_requests: [
            {
              timestamp_ms: 1_700_000_000_000,
              failed: true,
              fail_status_code: 429,
              fail_summary: 'rate limit exceeded',
              header_error_kind: 'rate_limit',
              header_error_code: 'quota_exceeded',
            },
            { timestamp_ms: 1_699_999_999_000, failed: false },
            { timestamp_ms: 1_699_999_998_000, failed: true },
          ],
          sync_status: 'ready',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    const statusTrack = renderer.root.findByProps({
      'data-account-request-status-track': 'true',
    });
    const renderedStatuses = statusTrack
      .findAll((node) => typeof node.props['data-request-status'] === 'string')
      .map((node) => node.props['data-request-status']);
    expect(renderedStatuses.slice(-3)).toEqual(['failed', 'success', 'failed']);
    expect(renderedStatuses.slice(0, -3).every((status) => status === 'empty')).toBe(true);
    const settledHistoryCallCount = mocks.getAccountHistory.mock.calls.length;
    expect(settledHistoryCallCount).toBeGreaterThan(0);

    await flushPromises();
    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(settledHistoryCallCount);
  });

  it('shows pending history without blocking account rows', async () => {
    mocks.files = [makeCodexFile('pending.json', 'auth-1', 'pending@example.com')];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockResolvedValue(
      makeAccountHistoryResponse([
        {
          row_key: 'pending.json\u0000auth-1',
          account_key: 'pending@example.com',
          matched: true,
          total_requests: 5,
          success_calls: 4,
          failure_calls: 1,
          total_tokens: 600,
          total_cost: 0.08,
          success_rate: 0.8,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'pending',
        },
      ])
    );

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(getAccountListItemTexts(renderer).join('\n')).toContain('pending.json');
  });

  it('keeps the account list usable when account history is unavailable', async () => {
    mocks.files = [makeCodexFile('offline.json', 'auth-1', 'offline@example.com')];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAccountHistory.mockRejectedValue(new Error('history offline'));

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(getAccountListItemTexts(renderer).join('\n')).toContain('offline.json');
  });

  it('renders the mobile filters entrypoint in the accounts toolbar', async () => {
    const renderer = await renderAccountsPage();

    expect(treeText(renderer)).toContain('accounts.mobile_filters_button');
    expect(treeText(renderer)).toContain('accounts.col_recent');

    await act(async () => {
      findButtonByText(renderer, 'accounts.mobile_filters_button').props.onClick();
    });
  });

  it('searches diagnostic-only Codex usage header snapshots without rendering them in quota', async () => {
    mocks.files = [
      makeCodexFile('codex-diagnostic.json', 'auth-1', 'diagnostic@example.com'),
      makeCodexFile('codex-other.json', 'auth-2', 'other@example.com'),
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: 1,
      from_ms: 0,
      to_ms: 1,
      items: [
        {
          event_hash: 'diagnostic-only',
          timestamp_ms: 1700000000000,
          auth_file_snapshot: 'codex-diagnostic.json',
          auth_index: 'auth-1',
          account_snapshot: 'diagnostic@example.com',
          auth_provider_snapshot: 'codex',
          header_trace_id: 'trace-diagnostic-only',
          header_error_kind: 'rate_limit',
          header_error_code: 'usage_limit_reached',
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);

    await act(async () => {
      findDetailButtonByName(renderer, 'codex-diagnostic.json').props.onClick();
    });
    await flushPromises();

    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(treeText(renderer)).toContain('accounts.quota_source_observed_header');

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);

    await act(async () => {
      findInputByAriaLabel(renderer, 'accounts.search_label').props.onChange({
        target: { value: 'trace-diagnostic-only' },
      });
    });

    const rowTexts = getAccountListItemTexts(renderer);
    expect(rowTexts).toHaveLength(1);
    expect(rowTexts[0]).toContain('codex-diagnostic.json');

    expect(treeText(renderer)).not.toContain('accounts.quota_source_observed_header');
    expect(treeText(renderer)).not.toContain('trace-diagnostic-only');
    expect(treeText(renderer)).not.toContain('usage_limit_reached');
  });

  it('loads quota history without automatically refreshing provider quota', async () => {
    mocks.files = [
      makeCodexFile('codex-a.json', 'auth-a', 'first@example.com'),
      makeCodexFile('codex-b.json', 'auth-b', 'second@example.com'),
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const resetLabel = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const resetAtMs = Date.parse(resetLabel);
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(mocks.files[0], {
        status: 'success',
        windows: [
          {
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 20,
            resetLabel,
            resetAtMs,
            resetAccuracy: 'exact',
            limitWindowSeconds: 5 * 60 * 60,
            modelScope: CODEX_MAIN_SCOPE,
          },
        ],
      }),
      ...buildCredentialScopedQuotaRecord(mocks.files[1], {
        status: 'success',
        windows: [
          {
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 30,
            resetLabel,
            resetAtMs,
            resetAccuracy: 'exact',
            limitWindowSeconds: 5 * 60 * 60,
            modelScope: CODEX_MAIN_SCOPE,
          },
        ],
      }),
    };
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      {
        authFileName: 'codex-a.json',
        authIndex: 'auth-a',
        recoverAtMs: Date.now() + 2 * 60 * 60 * 1000,
        disabledAtMs: Date.now() - 5 * 60 * 1000,
      },
    ]);

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).not.toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);

    await act(async () => {
      findDetailButtonByName(renderer, 'codex-a.json').props.onClick();
    });
    await flushPromises();

    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
    expect(treeText(renderer)).toContain('accounts.detail_overview_basis_cooldown');

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();
    expect(treeText(renderer)).toContain('accounts.detail_total_requests');
    expect(treeText(renderer)).toContain('accounts.detail_total_tokens');
    expect(treeText(renderer)).toContain('accounts.detail_total_cost');
    expect(
      renderer.root.findAllByProps({ 'data-account-quota-summary-strip': 'true' })
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({ 'data-account-quota-usage-summary': 'true' })
    ).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-account-quota-metrics': 'true' })).toHaveLength(1);
    const quotaMetrics = renderer.root.findByProps({ 'data-account-quota-metrics': 'true' });
    const quotaMetricIcons = quotaMetrics.findAll(
      (node) =>
        typeof node.props.className === 'string' && node.props.className.includes('metricIcon')
    );
    expect(quotaMetricIcons).toHaveLength(4);
    expect(quotaMetricIcons.map((node) => node.props.className)).toEqual([
      expect.stringContaining('metricIconBlue'),
      expect.stringContaining('metricIconTeal'),
      expect.stringContaining('metricIconAmber'),
      expect.stringContaining('metricIconGreen'),
    ]);
    expect(renderer.root.findAllByProps({ 'data-quota-window-group': 'standard' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-quota-card-mode': 'standard' })).toHaveLength(1);
    expect(treeText(renderer)).toContain('accounts.detail_quota_standard_title');
    expect(renderer.root.findAllByProps({ 'data-account-quota-evidence': 'true' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ 'data-quota-evidence-panel': 'reset' })).toHaveLength(0);
    const windowUsageRequest = mocks.getAccountWindowUsage.mock.calls[1]?.[2] as
      | AccountWindowUsageRequestForTest
      | undefined;
    expect(windowUsageRequest?.windows).toHaveLength(2);
    const windowUsageTargets = windowUsageRequest?.windows as Array<Record<string, unknown>>;
    expect(windowUsageTargets[0]).toMatchObject({
      row_key: 'codex-a.json\u0000auth-a',
      source: 'codex-a.json',
      auth_index: 'auth-a',
      provider_window_id: 'five-hour',
      period: 'current',
    });
    expect(windowUsageTargets[1]).toMatchObject({
      provider_window_id: 'five-hour',
      period: 'previous',
    });
    const historyRequestCount = mocks.getAccountHistory.mock.calls.length;

    await act(async () => {
      await renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
    });
    await flushPromises();

    expect(mocks.getAccountHistory).toHaveBeenCalledTimes(historyRequestCount + 1);
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(2);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(3);
    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_overview').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(3);
    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();
  });

  it('does not show an animated icon during automatic quota window loading', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const windowUsage = createDeferred<AccountWindowUsageResponseForTest>();
    mocks.getAccountWindowUsage.mockReturnValue(windowUsage.promise);

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    const quotaTab = renderer.root.findByType(AccountQuotaTab);
    expect(findLoadingSpinners(quotaTab)).toHaveLength(0);
    expect(quotaTab.props.historyRefreshing).toBe(false);

    await act(async () => {
      windowUsage.resolve({ generated_at_ms: 1, items: [] });
      await windowUsage.promise;
    });
    await flushPromises();
    expect(findLoadingSpinners(renderer.root.findByType(AccountQuotaTab))).toHaveLength(0);
  });

  it('does not refresh provider quota when opening a quota-tab deep link', async () => {
    const file = makeCodexFile('codex-deep-link.json', 'auth-deep-link', 'deep-link@example.com');
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex-deep-link.json%00auth-deep-link&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    const resetAtMs = Date.now() + 60 * 60 * 1000;
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      quotaInventoryObserved: true,
      fetchedAtMs: Date.now(),
      windows: [
        {
          id: 'five-hour',
          label: 'Five hours',
          usedPercent: 10,
          resetAtMs,
          resetLabel: new Date(resetAtMs).toISOString(),
          resetAccuracy: 'exact',
          limitWindowSeconds: 5 * 60 * 60,
        },
      ],
    });
    const quotaFetch = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
    mocks.getHeaderSnapshots
      .mockResolvedValueOnce({ generated_at_ms: 100, from_ms: 0, to_ms: 100, items: [] })
      .mockResolvedValueOnce({ generated_at_ms: 200, from_ms: 0, to_ms: 200, items: [] });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
    expect(quotaFetch).not.toHaveBeenCalled();
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);

    await act(async () => {
      await findButtonByText(renderer, 'common.refresh').props.onClick();
    });
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(2);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(2);
    expect(mocks.listCodexInspectionRuns.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.loadFiles.mock.invocationCallOrder[1]
    );
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(4);
    expect(quotaFetch).not.toHaveBeenCalled();
  });

  it('loads quota lifecycle after a deep-linked credential resolves asynchronously', async () => {
    const target = {
      name: 'xai-delayed.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-delayed-01',
      account: 'delayed@example.com',
      disabled: true,
    } as AuthFileItem;
    const rowKey = getAuthFileSelectionKey(target);
    mocks.files = [
      makeCodexFile('placeholder.json', 'placeholder-auth', 'placeholder@example.com'),
    ];
    mocks.authFilesLoading = true;
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(rowKey)}&tab=quota`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    vi.mocked(accountQuotaSnapshotApi.query).mockResolvedValue({
      generated_at_ms: 1,
      items: [
        {
          row_key: rowKey,
          account_key: rowKey,
          provider: 'xai',
          windows: [
            {
              provider_window_id: 'included-free-rolling-24h',
              window_kind: 'rolling_24h',
              window_mode: 'rolling',
              model_scope_kind: 'models',
              model_scope_key: 'grok-4.5-build-free',
              model_ids: ['grok-4.5-build-free'],
              source: 'response_body',
              observed_at_ms: 1,
              boundary_accuracy: 'estimated',
              duration_seconds: 24 * 60 * 60,
              used_percent: 100,
              remaining_percent: 0,
              stale: false,
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(accountQuotaSnapshotApi.query).not.toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).not.toHaveBeenCalled();

    await act(async () => {
      mocks.files = [target];
      mocks.authFilesLoading = false;
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    await flushPromises();

    expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
  });

  it('reloads lifecycle and window usage after detail quota refresh without loading history', async () => {
    const file = makeCodexFile('codex-refresh.json', 'auth-refresh', 'refresh@example.com');
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex-refresh.json%00auth-refresh&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const resetAtMs = Date.now() + 5 * 60 * 60 * 1000;
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      quotaInventoryObserved: true,
      fetchedAtMs: Date.now(),
      windows: [
        {
          id: 'five-hour',
          label: 'Five hours',
          usedPercent: 10,
          resetAtMs,
          resetLabel: new Date(resetAtMs).toISOString(),
          resetAccuracy: 'exact',
          limitWindowSeconds: 5 * 60 * 60,
        },
      ],
    });
    const quotaFetch = vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
    mocks.getAccountHistory.mockClear();

    await act(async () => {
      const detailRefreshButton = renderer.root
        .findByType(Drawer)
        .findAllByType(Button)
        .find((node) => readText(node.props.children).includes('accounts.refresh_quota'));
      if (!detailRefreshButton) throw new Error('Detail quota refresh button not found');
      detailRefreshButton.props.onClick();
      await Promise.resolve();
    });
    await flushPromises();
    await flushPromises();

    expect(quotaFetch).toHaveBeenCalledTimes(1);
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalledTimes(2);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(4);
    expect(mocks.getAccountHistory).not.toHaveBeenCalled();
  });

  it('preserves list window usage presentation across re-renders and clock progression', async () => {
    const file = makeCodexFile('codex-stable.json', 'auth-stable', 'stable@example.com');
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const resetLabel = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const resetAtMs = Date.parse(resetLabel);
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(file, {
        status: 'success',
        windows: [
          {
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 40,
            resetLabel,
            resetAtMs,
            resetAccuracy: 'exact',
            limitWindowSeconds: 5 * 60 * 60,
            modelScope: CODEX_MAIN_SCOPE,
          },
        ],
      }),
    };

    mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
      return {
        generated_at_ms: Date.now(),
        items: request.windows.map((w: any) => ({
          request_key: w.request_key,
          row_key: w.row_key,
          window_key: w.window_key,
          provider_window_id: w.provider_window_id,
          period: w.period,
          from_ms: w.from_ms,
          to_ms: w.to_ms,
          matched: true,
          total_requests: 10,
          success_calls: 10,
          failure_calls: 0,
          total_tokens: 50_000,
          total_cost: 0.5,
          success_rate: 1,
          last_seen_ms: Date.now() - 6 * 60 * 1000,
          scope_match_status: 'complete',
          unmatched_requests: 0,
          sync_status: 'ready',
        })),
      };
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
    expect(readText(card)).toContain('$0.50');
    expect(readText(card)).toContain('50.0K');

    // Simulate component re-render (e.g. mouse interaction or parent update)
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    const cardAfterRerender = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
    expect(readText(cardAfterRerender)).toContain('$0.50');
    expect(readText(cardAfterRerender)).toContain('50.0K');
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
  });

  it('rejects old detail quota usage after a same-row credential replacement', async () => {
    const original = makeCodexFile('detail-replacement.json', 'auth-detail', 'old-detail@example.com');
    const replacement = makeCodexFile(original.name, 'auth-detail', 'new-detail@example.com');
    const rowKey = getAuthFileSelectionKey(original);
    expect(getAuthFileSelectionKey(replacement)).toBe(rowKey);
    mocks.files = [original];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(rowKey)}&tab=quota`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const resetAtMs = Date.now() + 3 * 3600 * 1000;
    const quotaWindows = [{
      id: 'five-hour',
      label: 'Five hours',
      usedPercent: 40,
      resetLabel: new Date(resetAtMs).toISOString(),
      resetAtMs,
      resetAccuracy: 'exact' as const,
      limitWindowSeconds: 5 * 3600,
      modelScope: CODEX_MAIN_SCOPE,
    }];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(original, {
        status: 'success',
        windows: quotaWindows,
      }),
    };
    let replaceStarted = false;
    mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
      if (replaceStarted) throw new Error('detail usage temporarily unavailable');
      return {
        generated_at_ms: Date.now(),
        items: request.windows.map((window) => ({
          request_key: window.request_key,
          row_key: window.row_key,
          window_key: window.window_key,
          provider_window_id: window.provider_window_id,
          period: window.period,
          from_ms: window.from_ms,
          to_ms: window.to_ms,
          matched: true,
          total_requests: 10,
          success_calls: 10,
          failure_calls: 0,
          total_tokens: 50_000,
          total_cost: 0.5,
          success_rate: 1,
          last_seen_ms: Date.now() - 1_000,
          scope_match_status: 'complete',
          unmatched_requests: 0,
          sync_status: 'ready',
        })),
      };
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].currentUsage
    ).toMatchObject({ totalCost: 0.5, totalTokens: 50_000 });

    replaceStarted = true;
    mocks.files = [replacement];
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(replacement, {
        status: 'success',
        windows: quotaWindows,
      }),
    };
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].currentUsage
    ).toBeNull();
    await flushPromises();
    expect(mocks.getAccountWindowUsage.mock.calls.some((call) =>
      call[2]?.windows.some((window) => window.account_snapshot === 'new-detail@example.com')
    )).toBe(true);
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].currentUsage
    ).toBeNull();
  });

  it('presents quota window with remaining in header, used and forecast in fixed slots, and reset at bottom right', async () => {
    const file = makeCodexFile('codex-slots.json', 'auth-slots', 'slots@example.com');
    mocks.files = [file];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const nowMs = Date.now();
    const resetLabel = new Date(nowMs + (2 * 60 + 30) * 60 * 1000).toISOString();
    const resetAtMs = Date.parse(resetLabel);
    mocks.quotaState.codexQuota = {
      ...buildCredentialScopedQuotaRecord(file, {
        status: 'success',
        fetchedAtMs: nowMs - 2 * 60 * 1000,
        windows: [
          {
            id: 'five-hour',
            label: '5h',
            usedPercent: 40,
            resetLabel,
            resetAtMs,
            resetAccuracy: 'exact',
            limitWindowSeconds: 5 * 60 * 60,
            modelScope: CODEX_MAIN_SCOPE,
          },
        ],
      }),
    };

    mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
      return {
        generated_at_ms: nowMs,
        items: request.windows.map((w: any) => ({
          request_key: w.request_key,
          row_key: w.row_key,
          window_key: w.window_key,
          provider_window_id: w.provider_window_id,
          period: w.period,
          from_ms: w.from_ms,
          to_ms: w.to_ms,
          matched: true,
          total_requests: 10,
          success_calls: 10,
          failure_calls: 0,
          total_tokens: 50_000,
          total_cost: 0.5,
          success_rate: 1,
          last_seen_ms: nowMs - 4 * 60 * 1000,
          scope_match_status: 'complete',
          unmatched_requests: 0,
          sync_status: 'ready',
        })),
      };
    });

    const expectedRelativeReset = formatQuotaResetRelative(resetAtMs, resetLabel, 'en');
    expect(expectedRelativeReset).toBeTruthy();

    const renderer = await renderAccountsPage();
    await flushPromises();

    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
    const cardText = readText(card);

    // 1. Header shows window label and percentage (without reset time)
    expect(cardText).toContain('5h');
    expect(cardText).toContain('Rem');
    expect(cardText).toContain('60%');
    expect(cardText).toContain(expectedRelativeReset);

    // 2. Second line displays "used" icon, current cost and token separated by slash
    expect(card.findAllByType(IconChartLine).length).toBeGreaterThan(0);
    expect(cardText).toContain('$0.50/50.0K');

    // 3. Second line displays "forecast" icon and predicted values separated by slash
    expect(card.findAllByType(IconTrendingUp).length).toBeGreaterThan(0);
    expect(cardText).toContain('$1.25/125.0K');

    // 4. Arrow must NOT be rendered
    expect(cardText).not.toContain('→');

    // 5. Reset time is rendered in usage line (bottom right), not in header
    const windowCards = card.findAll((node) => typeof node.props['data-account-quota-window'] === 'string');
    expect(windowCards).toHaveLength(1);
    const windowCard = windowCards[0];
    expect(windowCard.props.title).toContain('5h: Rem 60%');
    const headerNode = windowCard.children[0];
    const headerText = readText(headerNode);
    expect(headerText).not.toContain(expectedRelativeReset);

    // Usage line contains relative reset time at bottom right
    const usageLineNode = windowCard.children[2];
    const usageLineText = readText(usageLineNode);
    expect(usageLineText).toContain(expectedRelativeReset);
    expect(usageLineText).not.toContain(formatQuotaResetDisplay(resetAtMs, resetLabel, 'zh-CN'));
  });

  it('renders quota reset time in Chinese (e.g. 5 天后 / 5 小时后) at bottom right when locale is zh-CN', async () => {
    mocks.language = 'zh-CN';
    const nowMs = Date.now();
    const resetAtMs = nowMs + 5 * 24 * 60 * 60 * 1000 + 60 * 1000;
    const file = makeCodexFile('codex-reset-zh.json', 'auth-reset-zh', 'reset-zh@example.com');
    mocks.files = [file];

    mocks.quotaDisplayWindowsOverride = [
      buildAccountQuotaDisplayWindow({
        key: 'five-hour',
        kind: 'five_hour',
        label: '5h',
        remainingPercent: 80,
        usedPercent: 20,
        resetAtMs,
        resetLabel: '5d',
        source: 'codex',
        windowMode: 'fixed',
        limitWindowSeconds: 5 * 60 * 60,
        modelScope: { kind: 'all', complete: true },
        nowMs,
      }),
    ];

    const renderer = await renderAccountsPage();
    await flushPromises();

    const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
    const windowCards = card.findAll((node) => typeof node.props['data-account-quota-window'] === 'string');
    expect(windowCards).toHaveLength(1);
    const windowCard = windowCards[0];

    // Header contains label and percentage, but NOT reset time
    const headerNode = windowCard.children[0];
    const headerText = readText(headerNode);
    expect(headerText).toContain('5h');
    expect(headerText).toContain('剩余');
    expect(headerText).toContain('80%');
    expect(windowCard.props.title).toContain('5h: 剩余 80%');
    expect(headerText).not.toContain('5 天后');

    // Usage line contains reset time at bottom right
    const usageLineNode = windowCard.children[2];
    const usageLineText = readText(usageLineNode);
    expect(usageLineText).toContain('5 天后');
  });

  it('loads history for a deep-linked credential outside the visible page', async () => {
    mocks.files = Array.from({ length: 11 }, (_, index) =>
      makeCodexFile(
        `codex-history-${String(index + 1).padStart(2, '0')}.json`,
        `auth-history-${index + 1}`,
        `history-${index + 1}@example.com`
      )
    );
    const target = mocks.files[10];
    const targetKey = getAuthFileSelectionKey(target);
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(targetKey)}&tab=quota`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };

    const renderer = await renderAccountsPage();
    await flushPromises();

    const visibleKeys = renderer.root
      .findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      )
      .map((node) => String(node.props['data-account-card']));
    expect(visibleKeys).toHaveLength(10);
    expect(visibleKeys).not.toContain(targetKey);
    const request = mocks.getAccountHistory.mock.calls[0]?.[2] as AccountHistoryRequestForTest;
    expect(request.accounts).toHaveLength(11);
    expect(request.accounts).toContainEqual(expect.objectContaining({ row_key: targetKey }));
  });

  it('keeps rolling window usage visible across refreshes and detail drawer reopen', async () => {
    let currentTimeMs = 2_000_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      currentTimeMs += 1_000;
      return currentTimeMs;
    });
    const xaiFile = {
      name: 'xai-ops.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-ops-01',
      account: 'xai@example.com',
      disabled: true,
    } as AuthFileItem;
    const rowKey = 'xai-ops.json\u0000xai-ops-01';
    mocks.files = [xaiFile];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=xai-ops.json%00xai-ops-01&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    vi.mocked(accountQuotaSnapshotApi.query).mockResolvedValue({
      generated_at_ms: 1,
      items: [
        {
          row_key: rowKey,
          account_key: rowKey,
          provider: 'xai',
          windows: [
            {
              provider_window_id: 'included-free-rolling-24h',
              window_kind: 'rolling_24h',
              window_mode: 'rolling',
              model_scope_kind: 'models',
              model_scope_key: 'grok-4.5-build-free',
              model_ids: ['grok-4.5-build-free'],
              source: 'response_body',
              observed_at_ms: 1,
              boundary_accuracy: 'estimated',
              duration_seconds: 24 * 60 * 60,
              used_percent: 100,
              remaining_percent: 0,
              stale: false,
            },
          ],
        },
      ],
    });
    let usageRequestCount = 0;
    mocks.getAccountWindowUsage.mockImplementation(async (_base, _managementKey, request) => {
      usageRequestCount += 1;
      const totalRequests =
        usageRequestCount === 1
          ? 4
          : usageRequestCount === 2
            ? 5
            : usageRequestCount === 3
              ? 6
              : 7;
      const totalTokens =
        usageRequestCount === 1
          ? 9_939
          : usageRequestCount === 2
            ? 12_460
            : usageRequestCount === 3
              ? 14_981
              : 17_502;
      const windows = request.windows as Array<{
        request_key: string;
        row_key: string;
        window_key: string;
        provider_window_id: string;
        period: 'current' | 'previous' | 'previous_equal_range';
        from_ms: number;
        to_ms: number;
      }>;
      return {
        generated_at_ms: Date.now(),
        items: windows.map((window) => ({
          ...window,
          matched: true,
          total_requests: totalRequests,
          success_calls: totalRequests,
          failure_calls: 0,
          total_tokens: totalTokens,
          total_cost: 0.12,
          success_rate: 1,
          last_seen_ms: window.to_ms - 1,
          sync_status: 'ready',
        })),
      };
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(renderer.root.findByProps({ 'data-account-quota-usage-summary': 'true' })).toBeTruthy();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalledTimes(1);
    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
    const initialDrawerWindowUsageRequest = mocks.getAccountWindowUsage.mock.calls[0]?.[2] as
      | AccountWindowUsageRequestForTest
      | undefined;
    expect(initialDrawerWindowUsageRequest?.windows).toHaveLength(2);
    const firstCurrentTarget = (
      initialDrawerWindowUsageRequest?.windows as Array<{
        period: string;
        from_ms: number;
        to_ms: number;
      }>
    ).find((window) => window.period === 'current');
    expect(firstCurrentTarget).toBeDefined();
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].currentUsage
    ).toMatchObject({
      fromMs: firstCurrentTarget?.from_ms,
      toMs: firstCurrentTarget?.to_ms,
      totalRequests: 4,
      totalTokens: 9_939,
    });

    await act(async () => {
      renderer.root.findByType(AccountQuotaTab).props.onRefreshHistory();
      await Promise.resolve();
    });
    await flushPromises();
    await flushPromises();

    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
    const refreshedWindowUsageRequest = mocks.getAccountWindowUsage.mock.calls[
      mocks.getAccountWindowUsage.mock.calls.length - 1
    ]?.[2] as AccountWindowUsageRequestForTest | undefined;
    const refreshedCurrentTarget = (
      refreshedWindowUsageRequest?.windows as Array<{
        period: string;
        from_ms: number;
        to_ms: number;
      }>
    ).find((window) => window.period === 'current');
    expect(refreshedCurrentTarget?.from_ms).toBeGreaterThan(firstCurrentTarget?.from_ms ?? 0);
    expect(refreshedCurrentTarget?.to_ms).toBeGreaterThan(firstCurrentTarget?.to_ms ?? 0);
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].currentUsage
    ).toMatchObject({
      fromMs: refreshedCurrentTarget?.from_ms,
      toMs: refreshedCurrentTarget?.to_ms,
      totalRequests: 5,
      totalTokens: 12_460,
    });

    await act(async () => {
      renderer.root.findByType(Drawer).props.onClose();
    });
    await flushPromises();

    expect(renderer.root.findAllByType(AccountQuotaTab)).toHaveLength(0);

    await act(async () => {
      findDetailButtonByName(renderer, 'xai-ops.json').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();
    await flushPromises();

    expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(3);
    const reopenedWindowUsageRequest = mocks.getAccountWindowUsage.mock.calls[2]?.[2] as
      | AccountWindowUsageRequestForTest
      | undefined;
    const reopenedCurrentTarget = (
      reopenedWindowUsageRequest?.windows as Array<{
        period: string;
        from_ms: number;
        to_ms: number;
      }>
    ).find((window) => window.period === 'current');
    expect(reopenedCurrentTarget?.from_ms).toBeGreaterThan(refreshedCurrentTarget?.from_ms ?? 0);
    expect(reopenedCurrentTarget?.to_ms).toBeGreaterThan(refreshedCurrentTarget?.to_ms ?? 0);
    expect(
      renderer.root.findByType(AccountQuotaTab).props.detailView.quota.windows[0].currentUsage
    ).toMatchObject({
      fromMs: reopenedCurrentTarget?.from_ms,
      toMs: reopenedCurrentTarget?.to_ms,
      totalRequests: 6,
      totalTokens: 14_981,
    });
  });

  it('persists a successful empty provider inventory as a complete observation', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: 123_456,
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).toHaveBeenCalled();
    const writeCalls = vi.mocked(accountQuotaSnapshotApi.write).mock.calls;
    const entries = writeCalls[writeCalls.length - 1]?.[2];
    expect(entries).toEqual([
      expect.objectContaining({
        windows: [],
        observation: {
          source: 'api_query',
          source_observation_id: 'accounts-provider-query:123456',
          observed_at_ms: 123_456,
          inventory_scope_key: 'codex:rate-limits',
          inventory_mode: 'complete',
        },
      }),
    ]);
    const queryCalls = vi.mocked(accountQuotaSnapshotApi.query).mock.calls;
    expect(queryCalls[queryCalls.length - 1]?.[3]).toEqual({
      includeInactive: true,
    });
  });

  it('does not persist an unrecognized Codex success payload as an empty complete inventory', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [],
      quotaInventoryObserved: false,
      fetchedAtMs: 123_456,
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).not.toHaveBeenCalled();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalled();
  });

  it.each(['claude', 'antigravity', 'kimi'] as const)(
    'does not persist an unrecognized %s success payload as a complete inventory',
    async (provider) => {
      const file = {
        name: `${provider}.json`,
        type: provider,
        provider,
        authIndex: `${provider}-1`,
        account: `${provider}@example.com`,
        disabled: true,
      } as AuthFileItem;
      mocks.files = [file];
      mocks.location = {
        pathname: '/accounts',
        search: `?account=${encodeURIComponent(`${file.name}\u0000${file.authIndex}`)}&tab=quota`,
      };
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const commonState = {
        status: 'success' as const,
        quotaInventoryObserved: false,
        fetchedAtMs: 123_456,
      };
      if (provider === 'claude') {
        mocks.quotaState.claudeQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          windows: [],
        });
      } else if (provider === 'antigravity') {
        mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          groups: [],
          subscription: null,
          serverTimeOffsetMs: null,
        });
      } else {
        mocks.quotaState.kimiQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          rows: [],
        });
      }

      await renderAccountsPage();
      await flushPromises();
      await flushPromises();

      expect(accountQuotaSnapshotApi.write).not.toHaveBeenCalled();
      expect(accountQuotaSnapshotApi.query).toHaveBeenCalled();
    }
  );

  it.each(['codex', 'claude', 'antigravity', 'kimi'] as const)(
    'persists legacy cached %s windows with no inventory marker as partial evidence',
    async (provider) => {
      const fetchedAtMs = Date.now();
      const resetAtMs = fetchedAtMs + 7 * 24 * 60 * 60 * 1000;
      const file = {
        name: `${provider}.json`,
        type: provider,
        provider,
        authIndex: `${provider}-1`,
        account: `${provider}@example.com`,
        disabled: true,
      } as AuthFileItem;
      mocks.files = [file];
      mocks.location = {
        pathname: '/accounts',
        search: `?account=${encodeURIComponent(`${file.name}\u0000${file.authIndex}`)}&tab=quota`,
      };
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const commonState = {
        status: 'success' as const,
        fetchedAtMs,
      };
      if (provider === 'codex') {
        mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          windows: [
            {
              id: 'weekly',
              label: 'Weekly',
              usedPercent: 20,
              resetLabel: new Date(resetAtMs).toISOString(),
              resetAtMs,
              resetAccuracy: 'exact',
              limitWindowSeconds: 7 * 24 * 60 * 60,
            },
          ],
        });
      } else if (provider === 'claude') {
        mocks.quotaState.claudeQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          windows: [
            {
              id: 'seven-day',
              label: 'Seven days',
              usedPercent: 20,
              resetLabel: new Date(resetAtMs).toISOString(),
              resetAtMs,
              resetAccuracy: 'exact',
              limitWindowSeconds: 7 * 24 * 60 * 60,
            },
          ],
        });
      } else if (provider === 'antigravity') {
        mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          groups: [
            {
              id: 'gemini',
              label: 'Gemini models',
              models: ['gemini-2.5-pro'],
              buckets: [
                {
                  id: 'weekly',
                  label: 'Weekly limit',
                  window: '7d',
                  remainingFraction: 0.8,
                  resetTime: new Date(resetAtMs).toISOString(),
                },
              ],
            },
          ],
          subscription: null,
          serverTimeOffsetMs: null,
        });
      } else {
        mocks.quotaState.kimiQuota = buildCredentialScopedQuotaRecord(file, {
          ...commonState,
          rows: [
            {
              id: 'weekly',
              label: 'Weekly',
              used: 20,
              limit: 100,
              resetHint: new Date(resetAtMs).toISOString(),
              resetAtMs,
              resetAccuracy: 'exact',
              limitWindowSeconds: 7 * 24 * 60 * 60,
            },
          ],
        });
      }

      await renderAccountsPage();
      await flushPromises();
      await flushPromises();

      const writtenEntries: AccountQuotaSnapshotWriteEntry[] = vi
        .mocked(accountQuotaSnapshotApi.write)
        .mock.calls.flatMap((call) => call[2] ?? []);
      expect(writtenEntries).toContainEqual(
        expect.objectContaining({
          provider,
          observation: expect.objectContaining({
            source: 'api_query',
            observed_at_ms: fetchedAtMs,
            inventory_mode: 'partial',
          }),
        })
      );
    }
  );

  it('treats legacy xAI billing without a partial marker as partial evidence', async () => {
    const fetchedAtMs = Date.now();
    const resetAtMs = fetchedAtMs + 30 * 24 * 60 * 60 * 1000;
    const file = {
      name: 'xai.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-1',
      account: 'xai@example.com',
      disabled: true,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=xai.json%00xai-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs,
      billing: {
        periodType: 'monthly',
        usagePercent: null,
        productUsage: [],
        monthlyLimitCents: 10_000,
        usedCents: 2_500,
        includedUsedCents: 2_500,
        onDemandCapCents: null,
        onDemandUsedCents: null,
        onDemandUsedPercent: null,
        usedPercent: 25,
        billingPeriodStart: new Date(fetchedAtMs).toISOString(),
        billingPeriodEnd: new Date(resetAtMs).toISOString(),
      },
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const writtenEntries: AccountQuotaSnapshotWriteEntry[] = vi
      .mocked(accountQuotaSnapshotApi.write)
      .mock.calls.flatMap((call) => call[2] ?? []);
    expect(writtenEntries).toContainEqual(
      expect.objectContaining({
        provider: 'xai',
        observation: expect.objectContaining({
          source: 'api_query',
          observed_at_ms: fetchedAtMs,
          inventory_scope_key: 'xai:quota-windows',
          inventory_mode: 'partial',
        }),
      })
    );
  });

  it('does not persist legacy xAI success state without billing inventory', async () => {
    const file = {
      name: 'xai.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-1',
      account: 'xai@example.com',
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=xai.json%00xai-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs: Date.now(),
      billing: null,
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).not.toHaveBeenCalled();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalled();
  });

  it('persists partial Codex API and Header windows as separate observations', async () => {
    const fetchedAtMs = Date.now();
    const headerTimestampMs = fetchedAtMs - 1_000;
    const resetAtMs = fetchedAtMs + 7 * 24 * 60 * 60 * 1000;
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      quotaInventoryObserved: false,
      fetchedAtMs,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 20,
          resetLabel: new Date(resetAtMs).toISOString(),
          resetAtMs,
          resetAccuracy: 'exact',
          limitWindowSeconds: 7 * 24 * 60 * 60,
          modelScope: CODEX_MAIN_SCOPE,
        },
      ],
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: headerTimestampMs,
      from_ms: headerTimestampMs - 1_000,
      to_ms: headerTimestampMs,
      items: [
        {
          event_hash: 'newer-header-event',
          timestamp_ms: headerTimestampMs,
          model: CODEX_MAIN_MODEL,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 80,
          header_quota_recover_at_ms: headerTimestampMs + 5 * 60 * 60 * 1000,
        },
      ],
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const writeCalls = vi.mocked(accountQuotaSnapshotApi.write).mock.calls;
    const writtenEntries: AccountQuotaSnapshotWriteEntry[] =
      writeCalls[writeCalls.length - 1]?.[2] ?? [];
    const codexEntries = writtenEntries.filter((item) => item.provider === 'codex');
    expect(codexEntries).toHaveLength(2);
    const apiEntry = codexEntries.find((item) => item.observation?.source === 'api_query');
    expect(apiEntry).toMatchObject({
      observation: {
        source: 'api_query',
        source_observation_id: `accounts-provider-query:${fetchedAtMs}`,
        observed_at_ms: fetchedAtMs,
        inventory_scope_key: 'codex:rate-limits',
        inventory_mode: 'partial',
      },
      windows: [
        expect.objectContaining({
          provider_window_id: 'weekly',
          source: 'api_query',
          observed_at_ms: fetchedAtMs,
        }),
      ],
    });
    expect(apiEntry?.windows.some((window) => window.source === 'response_header')).toBe(false);

    const headerEntry = codexEntries.find((item) => item.observation?.source === 'response_header');
    expect(headerEntry).toMatchObject({
      observation: {
        source: 'response_header',
        source_observation_id: 'newer-header-event',
        observed_at_ms: headerTimestampMs,
        inventory_scope_key: 'codex:rate-limits',
        inventory_mode: 'partial',
      },
      windows: [
        expect.objectContaining({
          provider_window_id: 'usage-header-observed',
          source: 'response_header',
          observed_at_ms: headerTimestampMs,
        }),
      ],
    });
  });

  it('does not persist an older Header inventory behind a newer complete Codex API observation', async () => {
    const fetchedAtMs = Date.now();
    const headerTimestampMs = fetchedAtMs - 1_000;
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      quotaInventoryObserved: true,
      fetchedAtMs,
      windows: [
        {
          id: 'weekly',
          label: 'Weekly',
          usedPercent: 20,
          resetLabel: new Date(fetchedAtMs + 7 * 24 * 60 * 60 * 1000).toISOString(),
          resetAtMs: fetchedAtMs + 7 * 24 * 60 * 60 * 1000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 7 * 24 * 60 * 60,
        },
      ],
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: fetchedAtMs,
      from_ms: headerTimestampMs - 1_000,
      to_ms: fetchedAtMs,
      items: [
        {
          event_hash: 'older-header-event',
          timestamp_ms: headerTimestampMs,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 80,
          header_quota_recover_at_ms: headerTimestampMs + 5 * 60 * 60 * 1000,
        },
      ],
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const writeCalls = vi.mocked(accountQuotaSnapshotApi.write).mock.calls;
    const entries = writeCalls[writeCalls.length - 1]?.[2] ?? [];
    const codexEntries = entries.filter((item) => item.provider === 'codex');
    expect(codexEntries).toHaveLength(1);
    expect(codexEntries[0]?.observation?.source).toBe('api_query');
    expect(codexEntries.some((item) => item.observation?.source === 'response_header')).toBe(false);
  });

  it('persists partial xAI billing evidence without treating omitted periods as removed', async () => {
    const file = {
      name: 'xai.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-1',
      account: 'xai@example.com',
      disabled: true,
      planType: 'SuperGrok',
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=xai.json%00xai-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs: 123_456,
      billing: {
        periodType: 'monthly',
        usagePercent: null,
        productUsage: [],
        monthlyLimitCents: 10_000,
        usedCents: 2_500,
        includedUsedCents: 2_500,
        onDemandCapCents: null,
        onDemandUsedCents: null,
        onDemandUsedPercent: null,
        usedPercent: 25,
        billingPeriodStart: '2026-08-01T00:00:00Z',
        billingPeriodEnd: '2026-09-01T00:00:00Z',
        partial: true,
      },
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const writtenEntries: AccountQuotaSnapshotWriteEntry[] = vi
      .mocked(accountQuotaSnapshotApi.write)
      .mock.calls.flatMap((call) => call[2] ?? []);
    expect(writtenEntries).toContainEqual(
      expect.objectContaining({
        provider: 'xai',
        observation: expect.objectContaining({
          source: 'api_query',
          observed_at_ms: 123_456,
          inventory_scope_key: 'xai:quota-windows',
          inventory_mode: 'partial',
        }),
      })
    );
  });

  it('persists a Codex usage-header fallback as a partial rate-limit observation', async () => {
    const timestampMs = Date.now();
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [],
      quotaInventoryObserved: false,
      fetchedAtMs: timestampMs + 1_000,
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: timestampMs,
      from_ms: timestampMs - 1_000,
      to_ms: timestampMs,
      items: [
        {
          event_hash: 'header-fallback-event',
          timestamp_ms: timestampMs,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 25,
          header_quota_recover_at_ms: timestampMs + 60 * 60 * 1000,
        },
      ],
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    const writtenEntries: AccountQuotaSnapshotWriteEntry[] = vi
      .mocked(accountQuotaSnapshotApi.write)
      .mock.calls.flatMap((call) => call[2] ?? []);
    const headerEntry = writtenEntries.find(
      (entry) => entry.observation?.source === 'response_header'
    );
    expect(headerEntry).toEqual(
      expect.objectContaining({
        observation: {
          source: 'response_header',
          source_observation_id: 'header-fallback-event',
          observed_at_ms: timestampMs,
          inventory_scope_key: 'codex:rate-limits',
          inventory_mode: 'partial',
        },
        windows: expect.arrayContaining([
          expect.objectContaining({
            source: 'response_header',
            observed_at_ms: timestampMs,
          }),
        ]),
      })
    );
  });

  it('does not revive an unrecognized Codex inventory from an expired Header window', async () => {
    const generatedAtMs = Date.now();
    const timestampMs = generatedAtMs - 60 * 60 * 1000;
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [],
      quotaInventoryObserved: false,
      fetchedAtMs: generatedAtMs,
    });
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: generatedAtMs,
      from_ms: timestampMs,
      to_ms: generatedAtMs,
      items: [
        {
          event_hash: 'expired-header-event',
          timestamp_ms: timestampMs,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_quota_used_percent: 100,
          header_quota_recover_at_ms: generatedAtMs - 1,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).not.toHaveBeenCalled();
    expect(renderer.root.findAllByType(QuotaWindowCard)).toHaveLength(0);
  });

  it('does not persist a diagnostic-only Codex header as an empty partial observation', async () => {
    const timestampMs = Date.now();
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getHeaderSnapshots.mockResolvedValue({
      generated_at_ms: timestampMs,
      from_ms: timestampMs - 1_000,
      to_ms: timestampMs,
      items: [
        {
          event_hash: 'diagnostic-only-event',
          timestamp_ms: timestampMs,
          auth_file_snapshot: 'codex.json',
          auth_index: 'auth-1',
          account_snapshot: 'codex@example.com',
          auth_provider_snapshot: 'codex',
          header_trace_id: 'trace-diagnostic-only',
          response_metadata: {
            trace: { primary_trace_id: 'trace-diagnostic-only' },
          },
        },
      ],
    });

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).not.toHaveBeenCalled();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalled();
  });

  it('queries persisted quota lifecycle evidence when snapshot writing fails', async () => {
    const fetchedAtMs = Date.now();
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs,
      quotaInventoryObserved: true,
      windows: [
        {
          id: 'five-hour',
          label: 'Five hours',
          usedPercent: 20,
          resetLabel: new Date(fetchedAtMs + 5 * 60 * 60 * 1000).toISOString(),
          resetAtMs: fetchedAtMs + 5 * 60 * 60 * 1000,
          resetAccuracy: 'exact',
          limitWindowSeconds: 5 * 60 * 60,
        },
      ],
    });
    vi.mocked(accountQuotaSnapshotApi.write).mockRejectedValue(
      new Error('snapshot write unavailable')
    );

    await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).toHaveBeenCalled();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).toHaveBeenCalled();
  });

  it('loads Manager quota snapshots without issuing monitoring requests when collection is disabled', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      disabled: true,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: '?account=codex.json%00auth-1&tab=quota',
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs: 123_456,
      quotaInventoryObserved: true,
      windows: [],
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await flushPromises();

    expect(accountQuotaSnapshotApi.write).toHaveBeenCalled();
    expect(accountQuotaSnapshotApi.query).toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).not.toHaveBeenCalled();
    expect(mocks.getAccountHistory).not.toHaveBeenCalled();

    const quotaTab = renderer.root.findByType(AccountQuotaTab);
    expect(quotaTab.props.historyAvailable).toBe(false);
    expect(findHostButtonByText(renderer, 'accounts.refresh_history').props.disabled).toBe(true);

    await act(async () => {
      await quotaTab.props.onRefreshHistory();
    });
    expect(mocks.getAccountHistory).not.toHaveBeenCalled();
  });

  it('keeps quota display available when the Manager Server monitoring path is unavailable', async () => {
    const resetAtMs = Date.now() + 60 * 60 * 1000;
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: '',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(mocks.files[0], {
      status: 'success',
      windows: [
        {
          id: 'five-hour',
          label: 'Five hours',
          usedPercent: 20,
          resetLabel: new Date(resetAtMs).toISOString(),
          resetAtMs,
          resetAccuracy: 'exact',
          limitWindowSeconds: 5 * 60 * 60,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(treeText(renderer)).toContain('Five hours');
    expect(treeText(renderer)).toContain('accounts.detail_quota_remaining_label');
    expect(accountQuotaSnapshotApi.write).not.toHaveBeenCalled();
    expect(accountQuotaSnapshotApi.query).not.toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).not.toHaveBeenCalled();
  });

  it('renders metadata-only weekly quota window for unknown-plan xAI credential in quota tab', async () => {
    const periodStartMs = Date.parse('2026-09-05T00:00:00Z');
    const periodEndMs = Date.parse('2026-09-12T00:00:00Z');
    const file = {
      name: 'xai-unknown.json',
      type: 'xai',
      provider: 'xai',
      authIndex: 'xai-unknown-1',
      account: 'xai-unknown@example.com',
      disabled: false,
      planType: null,
    } as AuthFileItem;
    mocks.files = [file];
    mocks.quotaState.xaiQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      fetchedAtMs: Date.now(),
      billing: {
        periodType: 'weekly',
        usagePercent: null,
        periodStart: '2026-09-05T00:00:00Z',
        periodEnd: '2026-09-12T00:00:00Z',
        productUsage: [],
        monthlyLimitCents: 0,
        usedCents: null,
        includedUsedCents: null,
        onDemandCapCents: null,
        onDemandUsedCents: null,
        onDemandUsedPercent: null,
        billingPeriodEnd: '2026-09-12T00:00:00Z',
        usedPercent: null,
      },
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'xai-unknown.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    const text = treeText(renderer);
    expect(text).not.toContain('accounts.detail_no_quota_windows');
    expect(renderer.root.findAllByType(QuotaWindowCard)).toHaveLength(1);
    const card = renderer.root.findByType(QuotaWindowCard);
    expect(card.props.window.kind).toBe('weekly');
    expect(card.props.window.usedPercent).toBeNull();
    expect(card.props.window.remainingPercent).toBeNull();
    expect(card.props.window.resetAtMs).toBe(periodEndMs);
    expect(card.props.window.cycleStartMs).toBe(periodStartMs);
    expect(card.props.window.cycleEndMs).toBe(periodEndMs);
  });

  it('associates credential detail tabs with their active panel', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });

    const tablist = renderer.root
      .findAllByProps({ role: 'tablist' })
      .find((node) => node.props['aria-label'] === 'accounts.detail_tablist_label');
    const panel = renderer.root.findByProps({ role: 'tabpanel' });
    const tabs = renderer.root
      .findAllByProps({ role: 'tab' })
      .filter((node) => node.props['aria-controls'] === panel.props.id);

    expect(tablist?.props['aria-label']).toBe('accounts.detail_tablist_label');
    expect(tabs).toHaveLength(5);
    expect(tabs.every((tab) => tab.props['aria-controls'] === panel.props.id)).toBe(true);
    expect(panel.props['aria-labelledby']).toBe('accounts-detail-tab-overview');
  });

  it('resets the detail drawer scroll position when switching tabs', async () => {
    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
      await Promise.resolve();
    });

    const drawer = renderer.root.findByType(Drawer);
    const bodyRef = drawer.props.bodyRef as { current: { scrollTop: number } | null };
    bodyRef.current = { scrollTop: 240 };

    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
      await Promise.resolve();
    });

    expect(bodyRef.current?.scrollTop).toBe(0);
  });

  it('uses the unified quota timestamp format for cooldown and reset-credit expiry', async () => {
    const cooldownRecoverAtMs = new Date(2026, 6, 30, 10, 5, 0, 0).getTime();
    const resetCreditExpiresAtMs = Date.now() + 2 * 24 * 60 * 60 * 1000;
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
        rateLimitResetCredits: [
          {
            id: 'reset-credit-1',
            status: 'available',
            grantedAt: new Date(resetCreditExpiresAtMs - 24 * 60 * 60 * 1000).toISOString(),
            expiresAt: new Date(resetCreditExpiresAtMs).toISOString(),
          },
        ],
      },
    };
    mocks.getActiveQuotaCooldowns.mockResolvedValue([
      {
        authFileName: 'codex.json',
        authIndex: 'auth-1',
        recoverAtMs: cooldownRecoverAtMs,
        disabledAtMs: cooldownRecoverAtMs - 60 * 60 * 1000,
      },
    ]);
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('reset-credit-1')])
    );

    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(readText(renderer.root.findByProps({ 'data-quota-cooldown-recover-at': 'true' }))).toBe(
      formatQuotaResetTimestamp(cooldownRecoverAtMs, 'en')
    );
    expect(
      readText(renderer.root.findByProps({ 'data-quota-reset-credit-expiry': 'reset-credit-1' }))
    ).toContain(formatQuotaResetTimestamp(resetCreditExpiresAtMs, 'en'));
    expect(
      renderer.root.findAllByProps({ 'data-account-quota-reset-records': 'true' })
    ).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-quota-evidence-panel': 'reset' })).toHaveLength(1);
    expect(renderer.root.findAllByProps({ 'data-quota-evidence-panel': 'fields' })).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({ 'data-quota-evidence-panel': 'diagnostics' })
    ).toHaveLength(0);
    expect(treeText(renderer)).toContain('codex_quota.reset_credits_card_subtitle');
    expect(treeText(renderer)).toContain('codex_quota.reset_credits_available_label');
    expect(treeText(renderer)).toContain('codex_quota.reset_credits_unit');
    expect(treeText(renderer)).toContain('codex_quota.reset_credits_expected_expiry_label');
    expect(treeText(renderer)).toContain('codex_quota.reset_credit_expiry_remaining_days');

    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(false);
    expect(resetAction.props.className).toContain('quotaResetAction');
    expect(renderer.root.findAllByProps({ 'data-quota-reset-count': 'true' })).toHaveLength(1);
    await act(async () => {
      resetAction.props.onClick();
    });
    await flushPromises();
    expect(mocks.showConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'codex_quota.reset_confirm_title' })
    );
    expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
  });

  it('renders granular hours remaining for reset credits with less than 24 hours to expiry (Issue #845)', async () => {
    const resetCreditExpiresAtMs = Date.now() + 12 * 60 * 60 * 1000;
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
        rateLimitResetCredits: [
          {
            id: 'reset-credit-12h',
            status: 'available',
            grantedAt: new Date(resetCreditExpiresAtMs - 24 * 60 * 60 * 1000).toISOString(),
            expiresAt: new Date(resetCreditExpiresAtMs).toISOString(),
          },
        ],
      },
    };

    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(treeText(renderer)).toContain('codex_quota.reset_credit_expiry_remaining_hours');
    expect(treeText(renderer)).not.toContain('codex_quota.reset_credit_expiry_remaining_days');
  });

  it('keeps reset records visible but disables reset when no credits remain', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 0,
        rateLimitResetCredits: [],
      },
    };

    const renderer = await renderAccountsPage();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();

    expect(
      renderer.root.findAllByProps({ 'data-account-quota-reset-records': 'true' })
    ).toHaveLength(1);
    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(true);
    expect(treeText(renderer)).toContain('codex_quota.reset_credits_unavailable_label');
    expect(mocks.showConfirmation).not.toHaveBeenCalled();
  });

  it('enables reset when only the reset-credit list carries display evidence', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCredits: [makeResetCredit('list-only-credit-1')],
      },
    };

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');

    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(false);
  });

  it('enables reset from quota snapshot evidence when the live quota has no credits', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
      },
    };
    vi.mocked(accountQuotaSnapshotApi.query).mockResolvedValueOnce({
      generated_at_ms: Date.now(),
      items: [
        {
          row_key: 'codex.json\u0000auth-1',
          account_key: 'codex.json\u0000auth-1',
          provider: 'codex',
          windows: [
            {
              provider_window_id: 'weekly',
              window_kind: 'weekly',
              window_mode: 'fixed',
              model_scope_kind: 'all',
              source: 'api_query',
              observed_at_ms: Date.now(),
              boundary_accuracy: 'derived',
              cycle_start_ms: Date.now() - 3_600_000,
              cycle_end_ms: Date.now() + 86_400_000,
              duration_seconds: 604_800,
              remaining_percent: 80,
              used_percent: 20,
              stale: false,
              reset_credits_available: 2,
              reset_credits: [{ id: 'snapshot-credit-1', expires_at_ms: Date.now() + 86_400_000 }],
            },
          ],
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');

    const resetRecords = renderer.root.findAllByProps({
      'data-account-quota-reset-records': 'true',
    });
    expect(resetRecords).toHaveLength(1);
    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(false);
  });

  it('verifies live reset credits before showing confirmation or consuming', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    const verification = createDeferred<ApiCallResult>();
    mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
      if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
        return verification.promise;
      }
      return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });

    const resetCalls = mocks.apiRequest.mock.calls.filter(([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL);
    expect(resetCalls).toHaveLength(1);
    expect(mocks.showConfirmation).not.toHaveBeenCalled();
    expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    const verifiedCredit = makeLiveRawResetCredit('verified-cred-1');
    verification.resolve({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      body: { available_count: 1, credits: [verifiedCredit] },
      bodyText: JSON.stringify({ available_count: 1, credits: [verifiedCredit] }),
    });
    await flushPromises();
    expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
  });

  it('skips consume and refreshes the quota when fresh verification reports zero credits', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
        resetCreditsDetailEvidenceAtMs: Date.now(),
        rateLimitResetCredits: [makeResetCredit('credit-1')],
      },
    };
    mocks.apiRequest.mockResolvedValueOnce({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      body: { available_count: 0, credits: [] },
      bodyText: '{"available_count":0,"credits":[]}',
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();

    expect(mocks.showConfirmation).not.toHaveBeenCalled();
    expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].status).toBe('success');
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBe(0);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_no_credits:codex@example.com',
      'info'
    );
  });

  it('reports a verification failure when reset-credit availability is unknown', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
        resetCreditsDetailEvidenceAtMs: Date.now(),
        rateLimitResetCredits: [makeResetCredit('credit-1')],
      },
    };
    mocks.apiRequest.mockRejectedValueOnce(new Error('reset endpoint unavailable'));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();

    expect(mocks.showConfirmation).not.toHaveBeenCalled();
    expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_verify_failed:codex@example.com:reset endpoint unavailable',
      'error'
    );
    expect(mocks.showNotification).not.toHaveBeenCalledWith(
      'codex_quota.reset_no_credits:codex@example.com',
      'info'
    );
  });

  it('confirms with the fresh verified count instead of the displayed count', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 5,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();

    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      message: string;
      confirmText: string;
    };
    expect(confirmation.message).toBe('codex_quota.reset_confirm_message:codex@example.com:1');
    expect(confirmation.confirmText).toBe('codex_quota.reset_button:1');
  });

  it('consumes once and commits the refreshed quota after confirmation', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_CONFIG, 'fetchQuota')
      .mockResolvedValueOnce(makeCodexQuotaData(0));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).toHaveBeenCalledWith('auth-1', expect.anything());
    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].status).toBe('success');
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBe(0);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_success:codex@example.com',
      'success'
    );
  });

  it('runs a single verification when reset is clicked twice quickly', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    const verification = createDeferred<ApiCallResult>();
    mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
      if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
        return verification.promise;
      }
      return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    await act(async () => {
      resetAction.props.onClick();
      resetAction.props.onClick();
    });

    const resetCalls = mocks.apiRequest.mock.calls.filter(
      ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
    );
    expect(resetCalls).toHaveLength(1);
    const verifiedCredit = makeLiveRawResetCredit('single-flight-cred-1');
    verification.resolve({
      statusCode: 200,
      hasStatusCode: true,
      header: {},
      body: { available_count: 1, credits: [verifiedCredit] },
      bodyText: JSON.stringify({ available_count: 1, credits: [verifiedCredit] }),
    });
    await flushPromises();
    expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
  });

  it('releases the reset lock when confirmation is cancelled so the credential can retry', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
        resetCreditsDetailEvidenceAtMs: Date.now(),
        rateLimitResetCredits: [makeResetCredit('credit-1')],
      },
    };
    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const firstConfirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onCancel: () => void;
    };
    await act(async () => {
      firstConfirmation.onCancel();
    });
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();

    const resetCalls = mocks.apiRequest.mock.calls.filter(
      ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
    );
    expect(resetCalls).toHaveLength(2);
    expect(mocks.showConfirmation).toHaveBeenCalledTimes(2);
    expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
  });

  it('consumes exactly once when the confirmation callback fires twice', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockResolvedValueOnce(makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')]))
      .mockResolvedValue(makeCodexQuotaData(0));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
  });

  it('shows a reset failure when consuming the credit fails', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );
    mocks.consumeResetCredit.mockRejectedValueOnce(new Error('consume rejected'));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_failed:codex@example.com:consume rejected',
      'error'
    );
    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBe(1);
  });

  it('treats a failed post-reset refresh as a partial success without restoring credits', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockRejectedValueOnce(new Error('refresh failed'));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_partial_success:codex@example.com',
      'warning'
    );
    const failedResetCalls = mocks.showNotification.mock.calls.filter(
      (call) => typeof call[0] === 'string' && call[0].startsWith('codex_quota.reset_failed')
    );
    expect(failedResetCalls).toHaveLength(0);
    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBeNull();
    expect(committed['codex.json::auth-1'].rateLimitResetCredits).toEqual([]);
  });

  it('discards quota requests started before the reset transaction', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    const staleQuotaResult = createDeferred<CodexQuotaData>();
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockImplementationOnce(() => staleQuotaResult.promise);
    vi.spyOn(CODEX_CONFIG, 'fetchQuota')
      .mockResolvedValueOnce(makeCodexQuotaData(0));

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    await flushPromises();
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    staleQuotaResult.resolve(makeCodexQuotaData(5));
    await flushPromises();

    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBe(0);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_success:codex@example.com',
      'success'
    );
  });

  it('discards quota refreshes started after verification but before consume completes', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    const staleQuotaResult = createDeferred<CodexQuotaData>();
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
      .mockImplementationOnce(() => staleQuotaResult.promise);
    vi.spyOn(CODEX_CONFIG, 'fetchQuota')
      .mockResolvedValueOnce(makeCodexQuotaData(0));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      void findHostButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    staleQuotaResult.resolve(makeCodexQuotaData(1, [makeResetCredit('stale-credit-1')]));
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBe(0);
    expect(committed['codex.json::auth-1'].rateLimitResetCredits).toEqual([]);
  });

  it('keeps reset available for disabled credentials with a valid auth index', async () => {
    const file = {
      ...makeCodexFile('codex-disabled.json', 'auth-1', 'disabled@example.com'),
      disabled: true,
    };
    mocks.files = [file];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success' as const,
      windows: [],
      rateLimitResetCreditsAvailableCount: 1,
    });
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex-disabled.json');
    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(false);
    await act(async () => {
      resetAction.props.onClick();
    });
    await flushPromises();
    expect(mocks.showConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'codex_quota.reset_confirm_title' })
    );
  });

  it('does not reset gateway cooldown on normal healthy quota refresh', async () => {
    const file = makeCodexFile('codex-healthy.json', 'auth-healthy-1', 'healthy@example.com');
    mocks.files = [file];
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue({
      ...makeCodexQuotaData(),
      windows: [
        {
          id: 'five-hour',
          label: '5h',
          usedPercent: 10,
          resetLabel: 'later',
          resetAtMs: Date.now() + 3600000,
        },
      ],
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
    });
    await flushPromises();

    expect(mocks.resetQuota).not.toHaveBeenCalled();
  });

  describe('Codex cooldown reconciliation without reset credits', () => {
    const cooldownFile = (): AuthFileItem => ({
      ...makeCodexFile('codex-cooling.json', 'auth-cooling', 'cooling@example.com'),
      status: 'error',
      status_message: '{"error":{"type":"usage_limit_reached"}}',
      unavailable: true,
      next_retry_after: '2026-12-06T12:00:00Z',
    });
    const healthyQuota = (): CodexQuotaData => ({
      ...makeCodexQuotaData(),
      mainRateLimitHealthy: true,
      windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 0, resetLabel: '-' }],
    });
    const managerCooldown = (file: AuthFileItem): QuotaCooldownInfo => ({
      id: 42,
      updatedAtMs: Date.now() - 1000,
      authFileName: file.name,
      authIndex: String(file.authIndex),
      provider: 'codex',
      owner: 'cpamp_usage_429',
      createdAtMs: Date.now() - 1000,
      recoverAtMs: Date.now() + 3600_000,
    });

    const refreshAllQuota = async (renderer: ReactTestRenderer) => {
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });
    };
    const accountLockKey = (file: AuthFileItem, accountId: string | null = null) =>
      buildCodexResetCreditLockKey({
        connectionFingerprint: createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey),
        accountId, storeKey: getQuotaCredentialStoreKey(file),
      });

    it.each(['Full Docker', 'CPA Panel'] as const)(
      'reconciles live healthy usage and stale cooling in %s',
      async (mode) => {
        const file = cooldownFile();
        mocks.files = [file];
        if (mode === 'Full Docker') {
          mocks.getActiveQuotaCooldowns.mockResolvedValue([managerCooldown(file)]);
        } else {
          mocks.panelFeatureAvailability.managerServiceBase = '';
        }
        mocks.apiRequest.mockResolvedValue({
          statusCode: 200, hasStatusCode: true, header: {}, bodyText: '',
          body: {
            rate_limit: {
              allowed: true, limit_reached: false,
              primary_window: { used_percent: 0, limit_window_seconds: 18000 },
              secondary_window: { used_percent: 0, limit_window_seconds: 604800 },
            },
          },
        });

        const renderer = await renderAccountsPage();
        mocks.loadFiles.mockClear();
        await act(async () => {
          await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
        });

        expect(mocks.resetQuota).toHaveBeenCalledExactlyOnceWith('auth-cooling', expect.anything());
        if (mode === 'Full Docker') {
          expect(mocks.recoverQuotaCooldown).toHaveBeenCalledExactlyOnceWith(
            'http://manager.local:18317', 'manager-key',
            {
              authFileName: file.name, authIndex: 'auth-cooling', provider: 'codex', mode: 'conditional',
              expectedCooldownId: 42, expectedUpdatedAtMs: expect.any(Number),
              expectedAccountId: undefined, expectedAccountSnapshot: 'cooling@example.com',
            }
          );
        } else {
          expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
          expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
        }
        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
        expect(mocks.loadFiles).toHaveBeenCalledWith({ silent: true, throwOnError: true });
      }
    );

    it.each([
      { member: ' COOLING@Example.COM ', expectedWrites: 1 },
      { member: 'retired-member@example.com', expectedWrites: 0 },
    ])('only treats a disabled credential as Manager-owned for compatible member $member', async ({
      member, expectedWrites,
    }) => {
      const file = { ...cooldownFile(), disabled: true };
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([
        { ...managerCooldown(file), accountSnapshot: member },
      ]);
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });

      expect(mocks.resetQuota).toHaveBeenCalledTimes(expectedWrites);
      expect(mocks.recoverQuotaCooldown).toHaveBeenCalledTimes(expectedWrites);
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it('does not reset a disabled credential if the Manager member changed before the first write', async () => {
      const file = { ...cooldownFile(), disabled: true };
      const original = { ...managerCooldown(file), accountSnapshot: 'cooling@example.com' };
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([original]);
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      mocks.getActiveQuotaCooldowns
        .mockResolvedValueOnce([original])
        .mockResolvedValueOnce([{ ...original, accountSnapshot: 'other-member@example.com' }]);
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });

      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.authFilesList).toHaveBeenCalledTimes(1);
    });

    it('does not reset in CPA Panel if the member changed before the first write', async () => {
      const file = cooldownFile();
      mocks.files = [file];
      mocks.panelFeatureAvailability.managerServiceBase = '';
      mocks.authFilesList.mockResolvedValue({
        files: [{ ...file, account: 'other-member@example.com' }],
      });
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });

      expect(mocks.authFilesList).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it.each([
      { hasCachedRecord: false, listFails: true },
      { hasCachedRecord: true, listFails: true },
      { hasCachedRecord: false, listFails: false },
    ])('preserves the quota result and warns only when the Manager list fails ($hasCachedRecord, $listFails)', async ({
      hasCachedRecord, listFails,
    }) => {
      const file = makeCodexFile('healthy.json', 'auth-healthy', 'member@example.com');
      const cooldown = { ...managerCooldown(file), accountSnapshot: 'member@example.com' };
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue(hasCachedRecord ? [cooldown] : []);
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      const displayedCooldown = () =>
        renderer.root.findByType(AccountQuotaTab).props.detailView.quota.cooldown;
      expect(displayedCooldown()).toEqual(hasCachedRecord ? cooldown : null);
      mocks.getActiveQuotaCooldowns.mockClear();
      mocks.showNotification.mockClear();
      if (listFails) {
        mocks.getActiveQuotaCooldowns.mockRejectedValue(new Error('Manager unavailable'));
      }
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });

      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(applyCodexQuotaCommits()[getQuotaCredentialStoreKey(file)]).toMatchObject({
        status: 'success',
        windows: healthyQuota().windows,
      });
      const successToast = expect.stringContaining('accounts.quota_refresh_success');
      const warning = 'codex_quota.cooldown_sync_failed';
      if (listFails) {
        expect(mocks.showNotification).toHaveBeenCalledWith(warning, 'warning');
        expect(mocks.showNotification).not.toHaveBeenCalledWith(successToast, 'success');
      } else {
        expect(mocks.showNotification).toHaveBeenCalledWith(successToast, 'success');
        expect(mocks.showNotification).not.toHaveBeenCalledWith(warning, 'warning');
      }
      expect(displayedCooldown()).toEqual(hasCachedRecord ? cooldown : null);
    });

    it('shares one batch baseline and one reconciliation without reusing per-write validation reads', async () => {
      const first = cooldownFile();
      const second = { ...first, name: 'other.json', authIndex: 'auth-other', account: 'other@example.com' };
      mocks.files = [first, second];
      const quota = createDeferred<CodexQuotaData>();
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockReturnValue(quota.promise);
      const renderer = await renderAccountsPage();
      mocks.getActiveQuotaCooldowns.mockClear();
      mocks.loadFiles.mockClear();
      await act(async () => { void findButtonByText(renderer, 'accounts.refresh_quota').props.onClick(); });
      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
      await act(async () => { quota.resolve(healthyQuota()); });
      expect(mocks.resetQuota).toHaveBeenCalledTimes(2);
      expect(mocks.resetQuota).toHaveBeenCalledWith('auth-cooling', expect.anything());
      expect(mocks.resetQuota).toHaveBeenCalledWith('auth-other', expect.anything());
      expect(mocks.authFilesList).toHaveBeenCalledTimes(2);
      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(4);
      expect(mocks.loadFiles).toHaveBeenCalledExactlyOnceWith({ silent: true, throwOnError: true });
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it('does not use a Manager baseline that first arrived after live quota', async () => {
      const file = cooldownFile();
      mocks.files = [file];
      const records = createDeferred<QuotaCooldownInfo[]>();
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      mocks.getActiveQuotaCooldowns.mockReturnValueOnce(records.promise);
      await act(async () => { void findButtonByText(renderer, 'accounts.refresh_quota').props.onClick(); });
      expect(applyCodexQuotaCommits()[getQuotaCredentialStoreKey(file)]?.status).toBe('success');
      await act(async () => { records.resolve([managerCooldown(file)]); });
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it.each([
      ['old Manager without version', { updatedAtMs: undefined }],
      ['conflicting Manager account ID', { accountId: 'other-workspace' }],
      ['pre-disabled credential', { earlyRecoveryBlocked: true }],
    ] as const)(
      'fails closed for %s before gateway or Manager writes', async (_reason, overrides) => {
        const file = { ...cooldownFile(), id_token: { account_id: 'workspace-1' } };
        mocks.files = [file];
        mocks.getActiveQuotaCooldowns.mockResolvedValue([{ ...managerCooldown(file), ...overrides }]);
        vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
        const renderer = await renderAccountsPage();
        await refreshAllQuota(renderer);
        expect(mocks.resetQuota).not.toHaveBeenCalled();
        expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      }
    );

    it.each(['account replacement', 'conflicting account IDs', 'reauth at the same locator', 'missing member and account', 'conflicting index aliases'])(
      'blocks %s between quota observation and final credential read', async (change) => {
        const file = { ...cooldownFile(), id_token: { account_id: 'workspace-1' }, modified: 100 };
        const replacement = change === 'account replacement' ? { ...file, id_token: { account_id: 'workspace-2' } } :
          change === 'conflicting account IDs' ? { ...file, chatgpt_account_id: 'workspace-2' } :
          change === 'reauth at the same locator' ? { ...file, modified: 200 } :
          change === 'conflicting index aliases' ? { ...file, auth_index: 'a-different-index' } :
          { ...file, account: 'display label', id_token: undefined };
        mocks.files = [file];
        mocks.panelFeatureAvailability.managerServiceBase = '';
        mocks.authFilesList.mockResolvedValue({ files: [replacement] });
        vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
        await refreshAllQuota(await renderAccountsPage());
        expect(mocks.authFilesList).toHaveBeenCalledTimes(1);
        expect(mocks.resetQuota).not.toHaveBeenCalled();
        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      }
    );

    it.each(['same credential', 'sibling credential sharing the Codex account'])(
      'keeps quota read-only when a reset transaction owns the %s', async (scope) => {
        const file = { ...cooldownFile(), id_token: { account_id: 'workspace-1' } };
        const sibling = { ...makeCodexFile('sibling.json', 'sibling-auth', 'sibling@example.com'), id_token: file.id_token };
        mocks.files = scope === 'same credential' ? [file] : [file, sibling];
        mocks.panelFeatureAvailability.managerServiceBase = '';
        const quota = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
        const lock = acquireCodexResetCreditLock(scope === 'same credential'
          ? accountLockKey(file) : accountLockKey(sibling, 'workspace-1'));
        expect(lock.acquired).toBe(true);
        try {
          const renderer = await renderAccountsPage();
          await openCodexQuotaTab(renderer, file.name);
          await refreshAllQuota(renderer);
          expect(quota).toHaveBeenCalled();
          expect(applyCodexQuotaCommits()[getQuotaCredentialStoreKey(file)]?.status).toBe('success');
          expect(renderer.root.findByProps({ 'data-quota-clear-cooldown': 'true' }).props.disabled).toBe(true);
          expect(mocks.resetQuota).not.toHaveBeenCalled();
          expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
          expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
        } finally {
          lock.release();
        }
      }
    );

    it('does not use a shared workspace ID as member evidence for a cooling credential', async () => {
      const file = { ...cooldownFile(), account: 'workspace label', id_token: { account_id: 'shared-workspace' } };
      const sibling = { ...makeCodexFile('sibling.json', 'auth-sibling', 'member@example.com'), id_token: file.id_token };
      mocks.files = [file, sibling];
      mocks.panelFeatureAvailability.managerServiceBase = '';
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      await refreshAllQuota(await renderAccountsPage());
      expect(mocks.authFilesList).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it('cancels cooldown writes when a different tab takes the reset lock during the live quota read', async () => {
      const file = { ...cooldownFile(), id_token: { account_id: 'workspace-1' } };
      mocks.files = [file];
      mocks.panelFeatureAvailability.managerServiceBase = '';
      const result = createDeferred<CodexQuotaData>();
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockReturnValue(result.promise);
      const values = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        get length() { return values.size; },
        key: (index: number) => [...values.keys()][index] ?? null,
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      });
      const renderer = await renderAccountsPage();
      await act(async () => { void findButtonByText(renderer, 'accounts.refresh_quota').props.onClick(); });
      values.set(`cpamp:codex-reset-credit-lock:${accountLockKey(file, 'workspace-1')}`, JSON.stringify({
        ownerId: 'another-tab', acquiredAtMs: Date.now(), expiresAtMs: Date.now() + 60_000,
      }));
      await act(async () => { result.resolve(healthyQuota()); });
      expect(applyCodexQuotaCommits()[getQuotaCredentialStoreKey(file)]?.status).toBe('success');
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it('keeps an unresolved persisted intent after its lock expired, including after account replacement', async () => {
      const file = { ...cooldownFile(), id_token: { account_id: 'new-workspace' } };
      mocks.files = [file];
      const values = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        get length() { return values.size; },
        key: (index: number) => [...values.keys()][index] ?? null,
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      });
      const key = accountLockKey(file, 'retired-workspace');
      const expected = recordCodexResetPendingIntent(key, {
        accountId: 'retired-workspace', authIndex: 'auth-cooling', creditId: 'credit-1',
        transactionId: 'tx-unknown', redeemRequestId: 'redeem-unknown', ownerId: 'closed-tab',
        status: 'outcome_unknown', nowMs: Date.now() - 120_000,
      });
      expect(isCodexResetCreditLocked(key)).toBe(false);
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await refreshAllQuota(renderer);
      expect(renderer.root.findByProps({ 'data-quota-clear-cooldown': 'true' }).props.disabled).toBe(true);
      expect(getCodexResetPendingIntent(key)).toEqual(expected);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it('recovers a standalone Manager-owned record without a gateway reset', async () => {
      const file = makeCodexFile('codex-active.json', 'auth-active', 'active@example.com');
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([managerCooldown(file)]);
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });
      expect(mocks.recoverQuotaCooldown).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it.each(['exhausted', 'unknown', '401', '403', 'invalid_grant', '503', 'manual disable'])(
      'does not clear cooldown for %s',
      async (reason) => {
        const file = cooldownFile();
        if (reason === 'manual disable') file.disabled = true;
        else if (!['exhausted', 'unknown'].includes(reason)) {
          file.status_message = reason === 'invalid_grant' ? reason : `HTTP ${reason}`;
        }
        mocks.files = [file];
        if (reason !== 'manual disable') mocks.getActiveQuotaCooldowns.mockResolvedValue([managerCooldown(file)]);
        vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue({
          ...healthyQuota(),
          mainRateLimitHealthy: reason !== 'unknown',
          windows: [{ id: 'weekly', label: 'Weekly', usedPercent: reason === 'exhausted' ? 100 : 0, resetLabel: '-' }],
        });
        const renderer = await renderAccountsPage();
        await act(async () => {
          await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
        });
        expect(mocks.resetQuota).not.toHaveBeenCalled();
        expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      }
    );

    it('ignores an older healthy result after a newer refresh reports exhaustion', async () => {
      const file = cooldownFile();
      mocks.files = [file];
      const old = createDeferred<CodexQuotaData>();
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockReturnValue(old.promise);
      vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue({
        ...healthyQuota(), mainRateLimitHealthy: false,
        windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 100, resetLabel: '-' }],
      });
      const renderer = await renderAccountsPage();
      await act(async () => {
        void findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });
      await act(async () => {
        findAccountCardButtonByAriaLabel(
          renderer, getAuthFileSelectionKey(file), 'accounts.refresh_quota'
        ).props.onClick();
      });
      await act(async () => { old.resolve(healthyQuota()); });
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
    });

    it('leaves a newer gateway retry deadline intact', async () => {
      const file = cooldownFile();
      mocks.files = [file];
      mocks.authFilesList.mockResolvedValue({
        files: [{ ...file, next_retry_after: '2026-12-07T12:00:00Z' }],
      });
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      await act(async () => {
        await findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
      });
      expect(mocks.authFilesList).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
    });

    it.each(['retry deadline extended', 'member changed'] as const)(
      'does not recover a Manager record with %s while gateway reset was pending',
      async (change) => {
        const file = cooldownFile();
        const original = { ...managerCooldown(file), accountSnapshot: 'cooling@example.com' };
        mocks.files = [file];
        mocks.getActiveQuotaCooldowns.mockResolvedValue([original]);
        vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
        const reset = createDeferred<Awaited<ReturnType<typeof mocks.resetQuota>>>();
        mocks.resetQuota.mockReturnValueOnce(reset.promise);
        const renderer = await renderAccountsPage();
        await act(async () => {
          void findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
        });
        expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
        mocks.getActiveQuotaCooldowns.mockResolvedValue([
          change === 'member changed'
            ? { ...original, accountSnapshot: 'other-member@example.com' }
            : { ...original, recoverAtMs: original.recoverAtMs + 1000 },
        ]);
        await act(async () => {
          reset.resolve({ status: 'ok', auth_index: 'auth-cooling', models: [] });
        });
        expect(mocks.authFilesList).toHaveBeenCalledTimes(2);
        expect(mocks.loadFiles).toHaveBeenCalledWith({ silent: true, throwOnError: true });
        expect(mocks.showNotification).toHaveBeenCalledWith('codex_quota.cooldown_sync_failed', 'warning');
        expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      }
    );

    it.each(['generation lost', 'transport failure'])(
      'reconciles a successful CPA write even if Manager returns %s', async (failure) => {
      const file = cooldownFile();
      const cooldown = managerCooldown(file);
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([cooldown]);
      if (failure === 'generation lost') mocks.recoverQuotaCooldown.mockResolvedValue({ recovered: false });
      else mocks.recoverQuotaCooldown.mockRejectedValue(new Error('Manager timed out'));
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const renderer = await renderAccountsPage();
      mocks.loadFiles.mockClear();
      await refreshAllQuota(renderer);
      expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
      expect(mocks.recoverQuotaCooldown).toHaveBeenCalledTimes(1);
      expect(mocks.loadFiles).toHaveBeenCalledExactlyOnceWith({ silent: true, throwOnError: true });
      expect(mocks.showNotification).toHaveBeenCalledWith('codex_quota.cooldown_sync_failed', 'warning');
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      await openCodexQuotaTab(renderer, file.name);
      expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.cooldown).toEqual(cooldown);
    });

    it('uses successful live quota after a historical authentication failure', async () => {
      const file = cooldownFile();
      mocks.files = [file];
      mocks.panelFeatureAvailability.managerServiceBase = '';
      mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
        status: 'error', windows: [], errorStatus: 401, error: 'invalid_grant',
        fetchedAtMs: Date.now() - 120_000,
      });
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      await refreshAllQuota(await renderAccountsPage());
      expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it.each(['cancel', 'confirm'])(
      'requires an explicit decision when the administrator clears exhausted gateway quota (%s)', async (action) => {
        const file = cooldownFile();
        mocks.files = [file];
        mocks.panelFeatureAvailability.managerServiceBase = '';
        vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue({
          ...healthyQuota(), mainRateLimitHealthy: false, mainRateLimitExhausted: true,
          windows: [{ id: 'weekly', label: 'Weekly', usedPercent: 100, resetLabel: '-' }],
        });
        const renderer = await renderAccountsPage();
        await openCodexQuotaTab(renderer, file.name);
        await act(async () => {
          renderer.root.findByProps({ 'data-quota-clear-cooldown': 'true' }).props.onClick();
        });
        expect(mocks.resetQuota).not.toHaveBeenCalled();
        expect(mocks.showConfirmation).toHaveBeenCalledWith(expect.objectContaining({
          message: 'codex_quota.cooldown_clear_exhausted_warning', variant: 'danger',
        }));
        const confirmation = mocks.showConfirmation.mock.calls[0][0] as {
          onConfirm: () => Promise<void>; onCancel: () => void;
        };
        await act(async () => {
          if (action === 'cancel') confirmation.onCancel();
          else await confirmation.onConfirm();
        });
        expect(mocks.resetQuota).toHaveBeenCalledTimes(action === 'confirm' ? 1 : 0);
        expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
        expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      }
    );

    it('does not run Manager recovery or reload a new connection when the CPA write settles late', async () => {
      const file = cooldownFile();
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([managerCooldown(file)]);
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const reset = createDeferred<Awaited<ReturnType<typeof mocks.resetQuota>>>();
      mocks.resetQuota.mockReturnValueOnce(reset.promise);
      const renderer = await renderAccountsPage();
      await act(async () => { void findButtonByText(renderer, 'accounts.refresh_quota').props.onClick(); });
      expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
      mocks.apiBase = 'http://cpa-replacement.local:8317';
      await act(async () => { renderer.update(<AccountsPage />); });
      mocks.loadFiles.mockClear();
      mocks.getActiveQuotaCooldowns.mockClear();
      await act(async () => { reset.resolve({ status: 'ok', auth_index: 'auth-cooling', models: [] }); });
      expect(mocks.loadFiles).not.toHaveBeenCalled();
      expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it('lets post-write reconciliation win over a late passive credential refresh', async () => {
      vi.useFakeTimers();
      mocks.useRealAuthFilesData = true;
      mocks.panelFeatureAvailability.managerServiceBase = '';
      const file = cooldownFile();
      mocks.authFilesList.mockResolvedValue({ files: [file] });
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      expect(renderer.root.findByType(AccountQuotaTab).props.gatewayCooldown).toBeDefined();
      const passive = createDeferred<{ files: AuthFileItem[] }>();
      mocks.authFilesList.mockReturnValueOnce(passive.promise);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      const readQuota = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      mocks.resetQuota.mockImplementationOnce(async () => {
        mocks.authFilesList.mockResolvedValue({ files: [{ ...file, status: 'active', status_message: '', unavailable: false }] });
        return { status: 'ok', auth_index: 'auth-cooling', models: [] };
      });
      await refreshAllQuota(renderer);
      expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
      expect(renderer.root.findByType(AccountQuotaTab).props.gatewayCooldown).toBeUndefined();
      await act(async () => { passive.resolve({ files: [file] }); });
      expect(renderer.root.findByType(AccountQuotaTab).props.gatewayCooldown).toBeUndefined();
      expect(readQuota).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
    });

    it.each([true, false])('clears cooldown explicitly and handles success=%s without credit use', async (success) => {
      const file = cooldownFile();
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([managerCooldown(file)]);
      const quota = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(healthyQuota());
      const reset = createDeferred<Awaited<ReturnType<typeof mocks.resetQuota>>>();
      mocks.resetQuota.mockReturnValueOnce(reset.promise);
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      const getButton = () => renderer.root.findByType(AccountQuotaTab).findAllByType('button').find(
        (button) => button.props['data-quota-clear-cooldown'] === 'true'
      )!;
      expect(readText(getButton().props.children)).toContain('codex_quota.cooldown_clear_action');
      await act(async () => {
        getButton().props.onClick();
        getButton().props.onClick();
      });
      expect(getButton().props.disabled).toBe(true);
      expect(mocks.resetQuota).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (success) reset.resolve({ status: 'ok', auth_index: 'auth-cooling', models: [] });
        else reset.reject(new Error('Gateway timeout'));
      });
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).toHaveBeenCalledTimes(success ? 1 : 0);
      expect(quota).toHaveBeenCalledTimes(success ? 2 : 1);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        success ? 'codex_quota.cooldown_clear_success' : 'codex_quota.cooldown_clear_failed',
        success ? 'success' : 'error'
      );
    });

    it.each([401, 403])('does not clear on a fresh %s response from Codex', async (status) => {
      const file = cooldownFile();
      mocks.files = [file];
      mocks.getActiveQuotaCooldowns.mockResolvedValue([managerCooldown(file)]);
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockRejectedValue(
        Object.assign(new Error('Authentication rejected'), { status })
      );
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      const clear = findHostButtonByText(renderer, 'codex_quota.cooldown_clear_action');
      await act(async () => { clear.props.onClick(); });
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.recoverQuotaCooldown).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith('codex_quota.cooldown_clear_failed', 'error');
    });
  });

  it('warns and skips gateway reset when upstream reports nothing_to_reset', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );
    mocks.consumeResetCredit.mockResolvedValueOnce({
      statusCode: 200,
      outcome: 'nothing_to_reset',
      code: 'nothing_to_reset',
      redeemRequestId: 'mock-redeem-req-1',
      requestedCreditId: 'default-cred',
      consumedCreditId: null,
      consumedCreditMismatch: false,
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('codex_quota.reset_nothing_to_reset'),
      'warning'
    );
  });

  it('reports partial success when gateway reset fails after credit consumed', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );
    mocks.consumeResetCredit.mockResolvedValueOnce({
      statusCode: 200,
      outcome: 'reset',
      code: 'reset',
      redeemRequestId: 'mock-redeem-req-1',
      requestedCreditId: 'default-cred',
      consumedCreditId: 'default-cred',
      consumedCreditMismatch: false,
      windowsReset: 2,
    });
    mocks.resetQuota.mockRejectedValueOnce(new Error('Gateway timeout'));

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).toHaveBeenCalledWith('auth-1', expect.anything());
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('codex_quota.reset_gateway_failed'),
      'warning'
    );
  });

  it('fails closed and skips gateway reset when upstream consume response is missing code outcome', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );
    mocks.consumeResetCredit.mockResolvedValueOnce({
      statusCode: 200,
      outcome: 'outcome_unknown',
      redeemRequestId: 'mock-redeem-req-1',
      requestedCreditId: 'default-cred',
      consumedCreditId: null,
      consumedCreditMismatch: false,
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('codex_quota.reset_unknown_still_available_unverified'),
      'warning'
    );
  });

  it('fails closed and skips gateway reset when upstream reports unrecognized outcome', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );
    mocks.consumeResetCredit.mockResolvedValueOnce({
      statusCode: 200,
      outcome: 'outcome_unknown',
      code: 'unknown_future_status',
      redeemRequestId: 'mock-redeem-req-1',
      requestedCreditId: 'default-cred',
      consumedCreditId: null,
      consumedCreditMismatch: false,
      errorMessage: 'unknown_future_status',
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).not.toHaveBeenCalled();
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.stringContaining('unknown_future_status'),
      'warning'
    );
  });

  it('converges stale UI credits read-only and skips gateway reset when upstream reports no_credit with 0 remaining', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
        resetCreditsDetailEvidenceAtMs: Date.now(),
        rateLimitResetCredits: [makeResetCredit('default-cred')],
      },
    };
    let afterConsume = false;
    mocks.apiRequest.mockImplementation(async (call?: { url?: string }): Promise<ApiCallResult> => {
      if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
        if (!afterConsume) {
          const liveCred = makeLiveRawResetCredit('default-cred');
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, credits: [liveCred] },
            bodyText: JSON.stringify({ available_count: 1, credits: [liveCred] }),
          };
        }
        return {
          statusCode: 200,
          hasStatusCode: true,
          header: {},
          body: { available_count: 0, credits: [] },
          bodyText: '{"available_count":0,"credits":[]}',
        };
      }
      return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
    });
    mocks.consumeResetCredit.mockImplementationOnce(async () => {
      afterConsume = true;
      return {
        statusCode: 200,
        outcome: 'no_credit',
        code: 'no_credit',
        redeemRequestId: 'mock-redeem-req-1',
        requestedCreditId: 'default-cred',
        consumedCreditId: null,
        consumedCreditMismatch: false,
      };
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).not.toHaveBeenCalled();
    const committed = applyCodexQuotaCommits();
    expect(committed['codex.json::auth-1'].rateLimitResetCreditsAvailableCount).toBe(0);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_no_credits:codex@example.com',
      'error'
    );
  });

  it('resets gateway cooldown when upstream reports already_redeemed', async () => {
    mocks.quotaState.codexQuota = {
      'codex.json': {
        status: 'success',
        authFileKey: 'codex.json::auth-1',
        windows: [],
        rateLimitResetCreditsAvailableCount: 1,
      },
    };
    vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(
      makeCodexQuotaData(1, [makeResetCredit('fresh-credit-1')])
    );
    mocks.consumeResetCredit.mockResolvedValueOnce({
      statusCode: 200,
      outcome: 'already_redeemed',
      code: 'already_redeemed',
      redeemRequestId: 'mock-redeem-req-1',
      requestedCreditId: 'default-cred',
      consumedCreditId: 'default-cred',
      consumedCreditMismatch: false,
    });

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex.json');
    await act(async () => {
      renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
    });
    await flushPromises();
    const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
      onConfirm: () => Promise<void>;
    };
    await act(async () => {
      await confirmation.onConfirm();
    });
    await flushPromises();

    expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
    expect(mocks.resetQuota).toHaveBeenCalledWith('auth-1', expect.anything());
    expect(mocks.showNotification).toHaveBeenCalledWith(
      'codex_quota.reset_success:codex@example.com',
      'success'
    );
  });

  it('keeps reset unavailable for runtime-only credentials', async () => {
    const file = {
      ...makeCodexFile('codex-runtime.json', 'auth-1', 'runtime@example.com'),
      runtimeOnly: true,
    };
    mocks.files = [file];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success' as const,
      windows: [],
      rateLimitResetCreditsAvailableCount: 1,
    });
    const fetchSpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota');

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex-runtime.json');
    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(true);
    await act(async () => {
      resetAction.props.onClick();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.showConfirmation).not.toHaveBeenCalled();
  });

  it('keeps reset unavailable without an auth index', async () => {
    const file = makeCodexFile('codex-noauth.json', '', 'noauth@example.com');
    mocks.files = [file];
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success' as const,
      windows: [],
      rateLimitResetCreditsAvailableCount: 1,
    });
    const fetchSpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota');

    const renderer = await renderAccountsPage();
    await openCodexQuotaTab(renderer, 'codex-noauth.json');
    const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetAction.props.disabled).toBe(true);
    await act(async () => {
      resetAction.props.onClick();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.showConfirmation).not.toHaveBeenCalled();
  });

  it('loads detail events filtered by auth file and auth index', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const renderer = await renderAccountsPage();
    mocks.getAnalytics.mockClear();

    const detailButton = renderer.root
      .findAll((node) => node.type === 'button')
      .find(
        (node) =>
          typeof node.props['aria-label'] === 'string' &&
          node.props['aria-label'].startsWith('accounts.open_detail:')
      );
    if (!detailButton) throw new Error('Detail button not found');

    await act(async () => {
      detailButton.props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const eventRequest = mocks.getAnalytics.mock.calls
      .map((call) => call[2] as AnalyticsRequestForTest)
      .find((request) => request.include?.events_page);

    expect(eventRequest?.filters).toEqual({
      auth_files: ['codex.json'],
      auth_indices: ['auth-1'],
    });
    expect(eventRequest?.include).toMatchObject({
      summary: true,
      summary_profile: 'compact',
      summary_percentiles: true,
      recent_failures: 1,
    });
    expect(eventRequest?.include?.events_page).toMatchObject({ limit: 20 });
  });

  it('does not show an animated icon during automatic diagnostic event loading', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const events = createDeferred<AnalyticsResponseForTest>();
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (analyticsRequest.include?.events_page) return events.promise;
        return makeEmptyAnalyticsResponse();
      }
    );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const panel = renderer.root.findByProps({ id: 'accounts-detail-tab-panel' });
    expect(findLoadingSpinners(panel)).toHaveLength(0);
    const refreshButton = panel
      .findAllByType(Button)
      .find((button) => readText(button.props.children).includes('common.refresh'));
    expect(refreshButton?.props.loading).toBe(false);

    await act(async () => {
      events.resolve(makeEventsResponse(makeAnalyticsEvent({ request_id: 'event-ready' })));
      await events.promise;
    });
    await flushPromises();

    expect(findLoadingSpinners(panel)).toHaveLength(0);

    const manualEvents = createDeferred<AnalyticsResponseForTest>();
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (analyticsRequest.include?.events_page) return manualEvents.promise;
        return makeEmptyAnalyticsResponse();
      }
    );
    await act(async () => {
      renderer.root.findByType(AccountDiagnosticsTab).props.onRefreshEvents();
      await Promise.resolve();
    });

    expect(findLoadingSpinners(panel)).toHaveLength(1);
    manualEvents.resolve(makeEventsResponse(makeAnalyticsEvent({ request_id: 'manual-ready' })));
    await flushPromises();
    expect(findLoadingSpinners(panel)).toHaveLength(0);
  });

  it('renders full-range activity summary and recent failure independently of the event page', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const activityTimestamp = new Date(2026, 7, 26, 17, 44, 5, 0).getTime();
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (!analyticsRequest.include?.events_page) return makeEmptyAnalyticsResponse();
        return {
          generated_at_ms: 2500,
          granularity: 'day',
          summary: {
            total_calls: 42,
            success_calls: 35,
            failure_calls: 7,
            success_rate: 35 / 42,
            input_tokens: 100,
            output_tokens: 50,
            total_tokens: 150,
            total_cost: 1.25,
            p95_latency_ms: 2345,
          },
          recent_failures: [
            {
              timestamp_ms: activityTimestamp,
              model: 'gpt-5',
              fail_status_code: 503,
              fail_summary: 'full-range failure',
            },
          ],
          events: {
            items: [makeAnalyticsEvent({ timestamp_ms: activityTimestamp, failed: false })],
            next_before_ms: 0,
            has_more: false,
            total_count: 42,
          },
        };
      }
    );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const requestsMetric = renderer.root.findByProps({
      'data-diagnostic-activity-metric': 'requests',
    });
    const failureRateMetric = renderer.root.findByProps({
      'data-diagnostic-activity-metric': 'failure-rate',
    });
    const latencyMetric = renderer.root.findByProps({
      'data-diagnostic-activity-metric': 'p95-latency',
    });
    expect(readText(requestsMetric)).toContain('42');
    expect(readText(failureRateMetric)).toContain('16.7%');
    expect(readText(latencyMetric)).toContain('2345 ms');
    expect(treeText(renderer)).toContain('full-range failure');
    expect(treeText(renderer)).toContain('08/26 17:44:05');
  });

  it('renders the diagnostics tab with the prototype layout marker and active tab state', async () => {
    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
    });

    const diagnosticShell = renderer.root.findByProps({ 'data-detail-tab': 'diagnostics' });
    expect(diagnosticShell.findByProps({ 'data-diagnostic-layout': 'prototype' })).toBeDefined();
    expect(diagnosticShell.findByProps({ 'data-diagnostic-card': 'conclusion' })).toBeDefined();
    expect(diagnosticShell.findByProps({ 'data-diagnostic-card': 'activity' })).toBeDefined();

    const selectedTabs = diagnosticShell
      .findAll((node) => node.type === 'button' && node.props['aria-selected'] === true)
      .filter((node) => node.props.role === 'tab');
    expect(selectedTabs).toHaveLength(1);
    expect(readText(selectedTabs[0])).toContain('accounts.detail_tab_diagnostics');
  });

  it('keeps the scoped monitoring link visible when the event list is empty', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (!analyticsRequest.include?.events_page) return makeEmptyAnalyticsResponse();
        return {
          generated_at_ms: 1,
          granularity: 'day',
          events: {
            items: [],
            next_before_ms: 0,
            has_more: false,
            total_count: 0,
          },
        };
      }
    );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const monitoringLink = renderer.root
      .findAll((node) => node.type === 'a')
      .find((node) => String(node.props.href).startsWith('#/monitoring?'));
    expect(monitoringLink?.props.href).toBe('#/monitoring?auth_file=codex.json&auth_index=auth-1');
    expect(treeText(renderer)).not.toContain('accounts.detail_diagnostic_candidate_evidence');
  });

  it('translates known action-candidate reason codes in diagnostic evidence', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.listAccountActionCandidates.mockResolvedValue({
      items: [
        {
          id: 9,
          actionType: 'reauth',
          status: 'pending',
          provider: 'codex',
          authFileName: 'codex.json',
          authIndex: 'auth-1',
          reasonCode: 'invalid_credentials',
          reason: 'Credentials are invalid or expired',
          firstSeenAtMs: 100,
          lastSeenAtMs: 200,
          hitCount: 2,
          createdAtMs: 100,
          updatedAtMs: 200,
        },
      ],
      pendingCount: 1,
    });

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    await flushPromises();

    const diagnosticEvidence = renderer.root.findByProps({ 'data-diagnostic-card': 'evidence' });
    expect(diagnosticEvidence.props.open).toBeUndefined();
    expect(treeText(renderer)).toContain('account_actions.reason_invalid_credentials');
    expect(treeText(renderer)).not.toContain('Credentials are invalid or expired');
  });

  it('reloads diagnostic analytics after an in-flight request is invalidated by closing the drawer', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    const firstEvents = createDeferred<AnalyticsResponseForTest>();
    let eventRequestCount = 0;
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (!analyticsRequest.include?.events_page) return makeEmptyAnalyticsResponse();
        eventRequestCount += 1;
        if (eventRequestCount === 1) return firstEvents.promise;
        return makeEventsResponse(
          makeAnalyticsEvent({ request_id: 'req-reloaded', event_hash: 'event-reloaded' })
        );
      }
    );

    const renderer = await renderAccountsPage();
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.root.findByType(Drawer).props.onClose();
    });
    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
    });
    await flushPromises();

    expect(eventRequestCount).toBe(2);
    expect(treeText(renderer)).toContain('req-reloaded');

    firstEvents.resolve(
      makeEventsResponse(makeAnalyticsEvent({ request_id: 'req-stale', event_hash: 'event-stale' }))
    );
    await flushPromises();
    expect(treeText(renderer)).toContain('req-reloaded');
    expect(treeText(renderer)).not.toContain('req-stale');
  });

  it('loads additional detail events with the returned cursor', async () => {
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (!analyticsRequest.include?.events_page) return makeEmptyAnalyticsResponse();
        const eventsPage = analyticsRequest.include.events_page as {
          before_ms?: number | null;
          before_id?: number | null;
        };
        if (eventsPage.before_ms === 100 && eventsPage.before_id === 7) {
          return {
            generated_at_ms: 1,
            granularity: 'day',
            events: {
              items: [makeAnalyticsEvent({ request_id: 'req-older', event_hash: 'event-older' })],
              next_before_ms: 0,
              has_more: false,
              total_count: 42,
            },
          };
        }
        return {
          generated_at_ms: 1,
          granularity: 'day',
          events: {
            items: [makeAnalyticsEvent({ request_id: 'req-latest', event_hash: 'event-latest' })],
            next_before_ms: 100,
            next_before_id: 7,
            has_more: true,
            total_count: 42,
          },
        };
      }
    );

    const renderer = await renderAccountsPage();
    mocks.getAnalytics.mockClear();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(treeText(renderer)).toContain('req-latest');

    await act(async () => {
      findButtonByText(renderer, 'accounts.detail_event_load_more').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const paginatedRequest = mocks.getAnalytics.mock.calls
      .map((call) => call[2] as AnalyticsRequestForTest)
      .find((request) => {
        const page = request.include?.events_page as
          | { before_ms?: number | null; before_id?: number | null }
          | undefined;
        return page?.before_ms === 100 && page.before_id === 7;
      });
    expect(paginatedRequest).toBeDefined();
    expect(treeText(renderer)).toContain('req-latest');
    expect(treeText(renderer)).toContain('req-older');
  });

  it('ignores stale detail-event responses after switching rows', async () => {
    mocks.files = [
      makeCodexFile('codex-a.json', 'auth-a', 'first@example.com'),
      makeCodexFile('codex-b.json', 'auth-b', 'second@example.com'),
    ];
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };

    const firstEvents = createDeferred<AnalyticsResponseForTest>();
    const secondEvents = createDeferred<AnalyticsResponseForTest>();
    mocks.getAnalytics.mockImplementation(
      async (_base: string, _key: string | undefined, request: unknown) => {
        const analyticsRequest = request as AnalyticsRequestForTest;
        if (!analyticsRequest.include?.events_page) {
          return makeEmptyAnalyticsResponse();
        }
        const fileName = analyticsRequest.filters?.auth_files?.[0];
        if (fileName === 'codex-a.json') return firstEvents.promise;
        if (fileName === 'codex-b.json') return secondEvents.promise;
        return makeEventsResponse(makeAnalyticsEvent({}));
      }
    );

    const renderer = await renderAccountsPage();
    mocks.getAnalytics.mockClear();

    await act(async () => {
      findDetailButtonByName(renderer, 'codex-a.json').props.onClick();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      findDetailButtonByName(renderer, 'codex-b.json').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_diagnostics').props.onClick();
      await Promise.resolve();
    });

    await act(async () => {
      secondEvents.resolve(
        makeEventsResponse(
          makeAnalyticsEvent({
            request_id: 'req-second',
            event_hash: 'event-second',
            auth_index: 'auth-b',
            source: 'codex-b.json',
          })
        )
      );
      await Promise.resolve();
    });

    expect(treeText(renderer)).toContain('req-second');

    await act(async () => {
      firstEvents.resolve(
        makeEventsResponse(
          makeAnalyticsEvent({
            request_id: 'req-first',
            event_hash: 'event-first',
            auth_index: 'auth-a',
            source: 'codex-a.json',
          })
        )
      );
      await Promise.resolve();
    });

    expect(treeText(renderer)).toContain('req-second');
    expect(treeText(renderer)).not.toContain('req-first');
  });

  it('consumes a scoped OAuth mutation marker and suppresses stale credential status', async () => {
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      modified: 1_000,
    } as AuthFileItem;
    mocks.files = [file];
    recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      createdAtMs: Date.now(),
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([]);
    expect(getAccountCardText(renderer, getAuthFileSelectionKey(file))).not.toContain(
      'accounts.health_reauth'
    );
  });
  it.each(['files', 'cooldowns', 'actions'] as const)(
    'keeps an OAuth mutation marker after a failed %s reload and consumes it on the next Accounts refresh',
    async (failedArtifact) => {
      const marker = recordAccountCredentialMutationMarker({
        connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
        provider: 'codex',
        createdAtMs: Date.now(),
      });
      if (failedArtifact === 'files') {
        mocks.loadFiles
          .mockImplementationOnce(async () => mocks.files)
          .mockRejectedValueOnce(new Error('temporary auth-file list failure'))
          .mockImplementation(async () => mocks.files);
      } else if (failedArtifact === 'cooldowns') {
        mocks.getActiveQuotaCooldowns.mockRejectedValueOnce(
          new Error('temporary cooldown list failure')
        );
      } else {
        mocks.listAccountActionCandidates.mockRejectedValueOnce(
          new Error('temporary action-candidate list failure')
        );
      }

      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([
        marker,
      ]);

      await act(async () => {
        await findButtonByText(renderer, 'common.refresh').props.onClick();
      });
      await flushPromises();

      expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual(
        []
      );
      expect(mocks.loadFiles).toHaveBeenCalledTimes(failedArtifact === 'files' ? 3 : 2);
      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(2);
      expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(2);
    }
  );
  it('does not acknowledge an old-connection OAuth marker when its reload finishes after a connection change', async () => {
    const marker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      createdAtMs: Date.now(),
    });
    const delayedCredentialReload = createDeferred<AuthFileItem[]>();
    mocks.loadFiles
      .mockImplementationOnce(async () => mocks.files)
      .mockImplementationOnce(() => delayedCredentialReload.promise)
      .mockImplementation(async () => mocks.files);

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);

    mocks.apiBase = 'http://cpa-b.local:8317';
    mocks.managementKey = 'key-b';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    await act(async () => {
      delayedCredentialReload.resolve(mocks.files);
      await delayedCredentialReload.promise;
    });
    await flushPromises();

    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([
      marker,
    ]);
    expect(listAccountCredentialMutationMarkers('http://cpa-b.local:8317:key-b')).toEqual([]);
  });
  it('keeps inspection, operational, quota, and raw status evidence newer than OAuth', async () => {
    const markerAtMs = 1_700_000_000_000;
    const newerEvidenceAtMs = markerAtMs + 10_000;
    const newerCandidateAtMs = newerEvidenceAtMs + 1_000;
    const file = {
      ...makeCodexFile('codex.json', 'auth-1', 'codex@example.com'),
      status: 'error',
      statusMessage: 'post_oauth_failure',
      updatedAtMs: newerEvidenceAtMs,
    } as AuthFileItem;
    const selectionKey = getAuthFileSelectionKey(file);
    mocks.files = [file];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(selectionKey)}&tab=overview`,
    };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: false,
    };
    mocks.localInspection = {
      savedAt: newerEvidenceAtMs,
      logs: [],
      logsCollapsed: true,
      actionFilter: 'all',
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      result: {
        settings: {},
        files: [file],
        startedAt: newerEvidenceAtMs - 1_000,
        finishedAt: newerEvidenceAtMs,
        summary: {
          totalFiles: 1,
          probeSetCount: 1,
          sampledCount: 1,
          disabledCount: 1,
          enabledCount: 0,
          deleteCount: 0,
          disableCount: 0,
          enableCount: 0,
          reauthCount: 1,
          keepCount: 0,
          usedPercentThreshold: 100,
          sampled: false,
          plannedActionPreview: [],
        },
        results: [
          {
            key: selectionKey,
            fileName: file.name,
            displayAccount: String(file.account ?? file.name),
            authIndex: String(file.authIndex ?? ''),
            accountId: null,
            accountSnapshot: String(file.account ?? ''),
            provider: 'codex',
            disabled: true,
            autoRecoverOwned: false,
            status: 'error',
            state: 'error',
            raw: file,
            action: 'reauth',
            actionReason: 'post OAuth inspection failure',
            statusCode: 401,
            usedPercent: null,
            isQuota: false,
            autoRecoverEligible: false,
            error: 'post OAuth inspection failure',
            actionHandled: false,
          },
        ],
      },
    };
    const cooldown = {
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      disabledAtMs: newerEvidenceAtMs,
      recoverAtMs: newerEvidenceAtMs + 10_000,
    };
    const candidate = {
      id: 1,
      actionType: 'reauth',
      status: 'pending',
      provider: 'codex',
      authFileName: file.name,
      authIndex: String(file.authIndex ?? ''),
      reason: 'post OAuth candidate',
      firstSeenAtMs: newerCandidateAtMs,
      lastSeenAtMs: newerCandidateAtMs,
      hitCount: 1,
      createdAtMs: newerCandidateAtMs,
      updatedAtMs: newerCandidateAtMs,
    };
    mocks.getActiveQuotaCooldowns.mockResolvedValue([cooldown]);
    mocks.listAccountActionCandidates.mockResolvedValue({
      pendingCount: 1,
      items: [candidate],
    });
    installCodexQuotaStoreMutationMock();
    const storeKey = getQuotaCredentialStoreKey(file);
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'error',
      windows: [],
      error: 'post OAuth quota failure',
      errorStatus: 429,
      failedAtMs: newerEvidenceAtMs,
    });
    recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      createdAtMs: markerAtMs,
    });

    const renderer = await renderAccountsPage();
    await flushPromises();

    expect(mocks.quotaState.codexQuota).toHaveProperty(storeKey);
    expect(getAccountCardText(renderer, selectionKey)).toContain('accounts.health_reauth');
    const overview = renderer.root.findByType(AccountOverviewTab).props.detailView;
    expect(overview.overview.recentStatus.statusMessage).toBe('post_oauth_failure');
    expect(overview.strategy.actionCandidates).toEqual([
      expect.objectContaining({ id: candidate.id, reason: candidate.reason }),
    ]);
    expect(renderer.root.findAllByProps({ 'data-overview-section': 'attention' })).toHaveLength(1);
    await act(async () => {
      findHostButtonByText(renderer, 'accounts.detail_tab_quota').props.onClick();
    });
    expect(renderer.root.findByType(AccountQuotaTab).props.detailView.quota.cooldown).toEqual(
      cooldown
    );
  });
  it('invalidates stale evidence for a same-provider credential first returned by OAuth reload', async () => {
    const markerAtMs = Date.now();
    const existingFile = makeCodexFile('existing.json', 'auth-existing', 'existing@example.com');
    const oauthFile = {
      ...makeCodexFile('oauth.json', 'auth-oauth', 'oauth@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      updatedAtMs: markerAtMs - 1_000,
    } as AuthFileItem;
    const oauthSelectionKey = getAuthFileSelectionKey(oauthFile);
    mocks.files = [existingFile];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(oauthSelectionKey)}&tab=overview`,
    };
    installCodexQuotaStoreMutationMock();
    const existingStoreKey = getQuotaCredentialStoreKey(existingFile);
    const existingQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: markerAtMs - 2_000,
      ...buildQuotaCredentialIdentity(existingFile),
    };
    const storeKey = getQuotaCredentialStoreKey(oauthFile);
    mocks.quotaState.codexQuota = {
      [existingStoreKey]: existingQuota,
      ...buildCredentialScopedQuotaRecord(oauthFile, {
        status: 'error',
        windows: [],
        error: 'stale OAuth quota failure',
        errorStatus: 429,
        failedAtMs: markerAtMs - 1_000,
      }),
    };
    mocks.loadFiles.mockImplementation(async () => {
      if (mocks.loadFiles.mock.calls.length === 1) return mocks.files;
      mocks.files = [existingFile, oauthFile];
      return mocks.files;
    });
    recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: markerAtMs,
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(1);
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([]);
    expect(mocks.quotaState.codexQuota).toHaveProperty(existingStoreKey, existingQuota);
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(storeKey);
    expect(getAccountCardText(renderer, oauthSelectionKey)).not.toContain('accounts.health_reauth');
  });
  it('keeps post-OAuth raw status and quota evidence for a credential first returned by reload', async () => {
    const markerAtMs = Date.now();
    const newerEvidenceAtMs = markerAtMs + 10_000;
    const existingFile = makeCodexFile('existing.json', 'auth-existing', 'existing@example.com');
    const oauthFile = {
      ...makeCodexFile('oauth.json', 'auth-oauth', 'oauth@example.com'),
      status: 'error',
      statusMessage: 'post_oauth_failure',
      updatedAtMs: newerEvidenceAtMs,
    } as AuthFileItem;
    const oauthSelectionKey = getAuthFileSelectionKey(oauthFile);
    mocks.files = [existingFile];
    mocks.location = {
      pathname: '/accounts',
      search: `?account=${encodeURIComponent(oauthSelectionKey)}&tab=overview`,
    };
    installCodexQuotaStoreMutationMock();
    const existingStoreKey = getQuotaCredentialStoreKey(existingFile);
    const existingQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: markerAtMs - 2_000,
      ...buildQuotaCredentialIdentity(existingFile),
    };
    const storeKey = getQuotaCredentialStoreKey(oauthFile);
    const oauthQuota = {
      status: 'error' as const,
      windows: [],
      error: 'post OAuth quota failure',
      errorStatus: 429,
      failedAtMs: newerEvidenceAtMs,
      ...buildQuotaCredentialIdentity(oauthFile),
    };
    mocks.quotaState.codexQuota = {
      [existingStoreKey]: existingQuota,
      [storeKey]: oauthQuota,
    };
    mocks.loadFiles.mockImplementation(async () => {
      if (mocks.loadFiles.mock.calls.length === 1) return mocks.files;
      mocks.files = [existingFile, oauthFile];
      return mocks.files;
    });
    recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: markerAtMs,
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(1);
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([]);
    expect(mocks.quotaState.codexQuota).toHaveProperty(existingStoreKey, existingQuota);
    expect(mocks.quotaState.codexQuota).toHaveProperty(storeKey, oauthQuota);
    expect(getAccountCardText(renderer, oauthSelectionKey)).toContain('accounts.health_limited');
    await act(async () => {
      findDetailButtonByName(renderer, oauthFile.name).props.onClick();
    });
    expect(
      renderer.root.findByType(AccountOverviewTab).props.detailView.overview.recentStatus
        .statusMessage
    ).toBe('post_oauth_failure');
  });
  it('preserves every existing same-provider quota when OAuth adds one credential', async () => {
    const markerAtMs = Date.now();
    const existingFiles = [
      makeCodexFile('existing-a.json', 'auth-a', 'a@example.com'),
      makeCodexFile('existing-b.json', 'auth-b', 'b@example.com'),
      makeCodexFile('existing-c.json', 'auth-c', 'c@example.com'),
    ];
    const oauthFile = {
      ...makeCodexFile('oauth-d.json', 'auth-d', 'd@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      updatedAtMs: markerAtMs - 1_000,
    } as AuthFileItem;
    mocks.files = existingFiles;
    installCodexQuotaStoreMutationMock();
    const existingQuotaByKey = Object.fromEntries(
      existingFiles.map((file, index) => [
        getQuotaCredentialStoreKey(file),
        {
          status: 'success' as const,
          windows: [],
          quotaInventoryObserved: true,
          fetchedAtMs: markerAtMs - (index + 2) * 1_000,
          ...buildQuotaCredentialIdentity(file),
        },
      ])
    );
    const oauthStoreKey = getQuotaCredentialStoreKey(oauthFile);
    const oauthStaleQuota = {
      status: 'error' as const,
      windows: [],
      error: 'stale OAuth quota failure',
      errorStatus: 429,
      failedAtMs: markerAtMs - 1_000,
      ...buildQuotaCredentialIdentity(oauthFile),
    };
    mocks.quotaState.codexQuota = {
      ...existingQuotaByKey,
      [oauthStoreKey]: oauthStaleQuota,
    };
    mocks.loadFiles.mockImplementation(async () => {
      if (mocks.loadFiles.mock.calls.length === 1) return mocks.files;
      mocks.files = [...existingFiles, oauthFile];
      return mocks.files;
    });
    const marker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline(existingFiles, 'codex'),
      requireObservedMutation: true,
      createdAtMs: markerAtMs,
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(marker).not.toBeNull();
    expect(mocks.quotaState.setCodexQuota).toHaveBeenCalledTimes(1);
    existingFiles.forEach((file) => {
      const key = getQuotaCredentialStoreKey(file);
      expect(mocks.quotaState.codexQuota).toHaveProperty(key, existingQuotaByKey[key]);
    });
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(oauthStoreKey);
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([]);
  });
  it('keeps existing quota and the OAuth marker when credential reload fails', async () => {
    const markerAtMs = Date.now();
    const existingFile = makeCodexFile('existing.json', 'auth-existing', 'existing@example.com');
    const existingStoreKey = getQuotaCredentialStoreKey(existingFile);
    const existingQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: markerAtMs - 1_000,
      ...buildQuotaCredentialIdentity(existingFile),
    };
    mocks.files = [existingFile];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = { [existingStoreKey]: existingQuota };
    const marker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: markerAtMs,
    });
    mocks.loadFiles
      .mockImplementationOnce(async () => mocks.files)
      .mockRejectedValueOnce(new Error('temporary auth-file list failure'))
      .mockImplementation(async () => mocks.files);

    await renderAccountsPage();
    await flushPromises();

    expect(marker).not.toBeNull();
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([
      marker,
    ]);
    expect(mocks.quotaState.setCodexQuota).not.toHaveBeenCalled();
    expect(mocks.quotaState.codexQuota).toHaveProperty(existingStoreKey, existingQuota);
  });
  it('preserves post-first-OAuth quota when consuming multiple same-provider OAuth markers', async () => {
    const now = Date.now();
    const firstMarkerAtMs = now - 30_000;
    const bQuotaAtMs = now - 20_000;
    const secondMarkerAtMs = now - 10_000;
    const existingFile = makeCodexFile('existing.json', 'auth-existing', 'existing@example.com');
    const firstOauthFile = makeCodexFile('shared.json', 'auth-b', 'b@example.com');
    const secondOauthFile = {
      ...makeCodexFile('shared.json', 'auth-c', 'c@example.com'),
      status: 'error',
      statusMessage: 'token_expired',
      updatedAtMs: secondMarkerAtMs - 100,
    } as AuthFileItem;
    const existingStoreKey = getQuotaCredentialStoreKey(existingFile);
    const firstOauthStoreKey = getQuotaCredentialStoreKey(firstOauthFile);
    const secondOauthStoreKey = getQuotaCredentialStoreKey(secondOauthFile);
    const existingQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: firstMarkerAtMs - 1_000,
      ...buildQuotaCredentialIdentity(existingFile),
    };
    const firstOauthQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: bQuotaAtMs,
      ...buildQuotaCredentialIdentity(firstOauthFile),
    };
    const secondOauthStaleQuota = {
      status: 'error' as const,
      windows: [],
      error: 'stale second OAuth quota failure',
      errorStatus: 429,
      failedAtMs: secondMarkerAtMs - 100,
      ...buildQuotaCredentialIdentity(secondOauthFile),
    };
    const reloadedFiles = [existingFile, firstOauthFile, secondOauthFile];
    mocks.files = [existingFile];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = {
      [existingStoreKey]: existingQuota,
      [firstOauthStoreKey]: firstOauthQuota,
      [secondOauthStoreKey]: secondOauthStaleQuota,
    };
    const firstMarker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: firstMarkerAtMs,
    });
    const secondMarker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile, firstOauthFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: secondMarkerAtMs,
    });
    mocks.loadFiles.mockImplementation(async () => {
      if (mocks.loadFiles.mock.calls.length === 1) return mocks.files;
      return reloadedFiles;
    });

    const renderer = await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();

    expect(firstMarker).not.toBeNull();
    expect(secondMarker).not.toBeNull();
    expect(mocks.quotaState.codexQuota).toHaveProperty(existingStoreKey, existingQuota);
    expect(mocks.quotaState.codexQuota).toHaveProperty(firstOauthStoreKey, firstOauthQuota);
    expect(mocks.quotaState.codexQuota).not.toHaveProperty(secondOauthStoreKey);
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([]);
    expect(publishAccountCredentialMutationRevision).toHaveBeenCalledTimes(1);
    expect(publishAccountCredentialMutationRevision).toHaveBeenCalledWith({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      kind: 'oauth',
    });
  });
  it('preserves confirmed OAuth quota when a newer marker remains unconfirmed after retry exhaustion', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const firstMarkerAtMs = now - 30_000;
    const bQuotaAtMs = now - 20_000;
    const secondMarkerAtMs = now - 10_000;
    const existingFile = makeCodexFile('existing.json', 'auth-existing', 'existing@example.com');
    const firstOauthFile = makeCodexFile('oauth-b.json', 'auth-b', 'b@example.com');
    const existingStoreKey = getQuotaCredentialStoreKey(existingFile);
    const firstOauthStoreKey = getQuotaCredentialStoreKey(firstOauthFile);
    const existingQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: firstMarkerAtMs - 1_000,
      ...buildQuotaCredentialIdentity(existingFile),
    };
    const firstOauthQuota = {
      status: 'success' as const,
      windows: [],
      quotaInventoryObserved: true,
      fetchedAtMs: bQuotaAtMs,
      ...buildQuotaCredentialIdentity(firstOauthFile),
    };
    mocks.files = [existingFile];
    installCodexQuotaStoreMutationMock();
    mocks.quotaState.codexQuota = {
      [existingStoreKey]: existingQuota,
      [firstOauthStoreKey]: firstOauthQuota,
    };
    const firstMarker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: firstMarkerAtMs,
    });
    const secondMarker = recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-a.local:8317:manager-key',
      provider: 'codex',
      baseline: createAccountCredentialMutationBaseline([existingFile, firstOauthFile], 'codex'),
      requireObservedMutation: true,
      createdAtMs: secondMarkerAtMs,
    });
    mocks.loadFiles.mockImplementation(async () => {
      if (mocks.loadFiles.mock.calls.length === 1) return mocks.files;
      mocks.files = [existingFile, firstOauthFile];
      return mocks.files;
    });

    await renderAccountsPage();
    await flushPromises();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await flushPromises();

    expect(firstMarker).not.toBeNull();
    expect(secondMarker).not.toBeNull();
    expect(mocks.quotaState.codexQuota).toHaveProperty(existingStoreKey, existingQuota);
    expect(mocks.quotaState.codexQuota).toHaveProperty(firstOauthStoreKey, firstOauthQuota);
    expect(listAccountCredentialMutationMarkers('http://cpa-a.local:8317:manager-key')).toEqual([
      secondMarker,
    ]);
    expect(publishAccountCredentialMutationRevision).toHaveBeenCalledTimes(1);
  });
  it('does not consume OAuth mutation markers from another CPA connection', async () => {
    recordAccountCredentialMutationMarker({
      connectionFingerprint: 'http://cpa-b.local:8317:key-b',
      provider: 'codex',
      createdAtMs: Date.now(),
    });

    await renderAccountsPage();
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(1);
    expect(listAccountCredentialMutationMarkers('http://cpa-b.local:8317:key-b')).toHaveLength(1);
  });
  it('polls passive Header and inspection evidence only while the accounts view is visible', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    const documentEvents = new EventTarget();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    });
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };

    await renderAccountsPage();
    await flushPromises();
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(1);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(2);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(2);

    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(2);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(2);

    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(mocks.getHeaderSnapshots).toHaveBeenCalledTimes(3);
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(3);
  });
  it('reflects externally enabled account state on 60s passive refresh and visibility return without status writes or quota probes', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    const documentEvents = new EventTarget();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    });
    mocks.useRealAuthFilesData = true;
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    const file = makeCodexFile('repro-codex.json', 'repro-auth', 'synthetic-account');
    let backendDisabled = true;
    mocks.authFilesList.mockImplementation(async () => ({
      files: [{ ...file, disabled: backendDisabled, unavailable: false, status: 'active' }],
    }));
    mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
      status: 'success',
      windows: [makeCodexQuotaWindow({ usedPercent: 20 })],
      planType: 'plus',
      updatedAt: Date.now(),
    });
    mocks.listCodexInspectionRuns.mockResolvedValue({ items: [] });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([]);

    const renderer = await renderAccountsPage();
    await flushPromises();
    const selectionKey = getAuthFileSelectionKey(file);
    const readCardState = () => {
      const card = findAccountCardByKey(renderer, selectionKey);
      const toggle = card.findByType(ToggleSwitch);
      const input = toggle.findByType('input');
      return {
        checked: input.props.checked as boolean,
        grey: String(card.props.className).includes('accountGridCardDisabled'),
        listCalls: mocks.authFilesList.mock.calls.length,
        headerCalls: mocks.getHeaderSnapshots.mock.calls.length,
        inspectionCalls: mocks.listCodexInspectionRuns.mock.calls.length,
      };
    };

    expect(readCardState()).toMatchObject({
      checked: false,
      grey: true,
      listCalls: 1,
      headerCalls: 1,
      inspectionCalls: 1,
    });

    backendDisabled = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushPromises();
    expect(readCardState()).toMatchObject({
      checked: true,
      grey: false,
      listCalls: 2,
      headerCalls: 2,
      inspectionCalls: 2,
    });

    backendDisabled = true;
    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await flushPromises();
    expect(readCardState()).toMatchObject({
      checked: false,
      grey: true,
      listCalls: 3,
      headerCalls: 3,
      inspectionCalls: 3,
    });
    expect(mocks.authFilesSetStatus).not.toHaveBeenCalled();
    expect(mocks.authFilesPatchFields).not.toHaveBeenCalled();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    expect(mocks.resetQuota).not.toHaveBeenCalled();
  });
  it('silently refreshes auth files in pure CPA Panel mode without calling Manager endpoints and pauses when disconnected', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    const documentEvents = new EventTarget();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    });
    mocks.useRealAuthFilesData = true;
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: '',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    const file = makeCodexFile('panel-only-codex.json', 'panel-auth', 'panel@example.com');
    let backendDisabled = true;
    mocks.authFilesList.mockImplementation(async () => ({
      files: [{ ...file, disabled: backendDisabled, unavailable: false, status: 'active' }],
    }));

    const renderer = await renderAccountsPage();
    await flushPromises();
    const selectionKey = getAuthFileSelectionKey(file);
    const readChecked = () =>
      findAccountCardByKey(renderer, selectionKey).findByType(ToggleSwitch).findByType('input')
        .props.checked as boolean;

    expect(readChecked()).toBe(false);
    expect(mocks.authFilesList).toHaveBeenCalledTimes(1);

    // 60s passive poll syncs disabled -> enabled in pure CPA Panel mode.
    backendDisabled = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushPromises();
    expect(readChecked()).toBe(true);
    expect(mocks.authFilesList).toHaveBeenCalledTimes(2);

    // Visibility return syncs enabled -> disabled in pure CPA Panel mode.
    backendDisabled = true;
    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(2);

    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await flushPromises();
    expect(readChecked()).toBe(false);
    expect(mocks.authFilesList).toHaveBeenCalledTimes(3);

    // Disconnected state must not poll auth-file list passively.
    mocks.connectionStatus = 'disconnected';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await flushPromises();
    expect(mocks.authFilesList).toHaveBeenCalledTimes(3);

    // Zero Manager Server API calls, zero status writes, zero upstream quota probes.
    expect(mocks.getHeaderSnapshots).not.toHaveBeenCalled();
    expect(mocks.listCodexInspectionRuns).not.toHaveBeenCalled();
    expect(mocks.getCodexInspectionRun).not.toHaveBeenCalled();
    expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
    expect(mocks.listAccountActionCandidates).not.toHaveBeenCalled();
    expect(mocks.getAccountHistory).not.toHaveBeenCalled();
    expect(mocks.getAccountWindowUsage).not.toHaveBeenCalled();
    expect(mocks.authFilesSetStatus).not.toHaveBeenCalled();
    expect(mocks.authFilesPatchFields).not.toHaveBeenCalled();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    expect(mocks.resetQuota).not.toHaveBeenCalled();
  });
  it('preserves rendered accounts on passive refresh failure, avoids request piling, and keeps manual refresh and local status toggles authoritative', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    const documentEvents = new EventTarget();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    });
    mocks.useRealAuthFilesData = true;
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: '',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    const file = {
      ...makeCodexFile('resilient-codex.json', 'resilient-auth', 'resilient@example.com'),
      id: 'resilient-codex.json',
    };
    const selectionKey = getAuthFileSelectionKey(file);
    const initialItem = { ...file, disabled: true, unavailable: false, status: 'active' };
    mocks.authFilesList.mockResolvedValueOnce({ files: [initialItem] });

    const renderer = await renderAccountsPage();
    await flushPromises();
    const readCard = () => findAccountCardByKey(renderer, selectionKey);
    const readChecked = () =>
      readCard().findByType(ToggleSwitch).findByType('input').props.checked as boolean;

    expect(readChecked()).toBe(false);
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(false);

    // 1. Passive refresh failure preserves loaded cards, emits no error notification, and never strands loading.
    mocks.authFilesList.mockRejectedValueOnce(new Error('temporary cpa failure'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushPromises();
    expect(readChecked()).toBe(false);
    expect(findLoadingSpinners(renderer.root)).toHaveLength(0);
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(false);
    expect(mocks.showNotification).not.toHaveBeenCalled();

    // 2. Repeated passive triggers while one silent refresh is in flight do not pile up authFilesApi.list calls.
    const slowSilent = createDeferred<{ files: AuthFileItem[] }>();
    mocks.authFilesList.mockReturnValueOnce(slowSilent.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(3);
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(false);

    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(3);

    // 3. Clicking manual Refresh while a silent refresh is in flight supersedes the silent response and clears loading cleanly.
    const manualRefresh = createDeferred<{ files: AuthFileItem[] }>();
    const enabledItem = { ...file, disabled: false, unavailable: false, status: 'active' };
    mocks.authFilesList.mockReturnValueOnce(manualRefresh.promise);
    await act(async () => {
      findButtonByText(renderer, 'common.refresh').props.onClick();
      await Promise.resolve();
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(4);
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(true);

    await act(async () => {
      manualRefresh.resolve({ files: [enabledItem] });
      await Promise.resolve();
    });
    await flushPromises();
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(false);
    expect(readChecked()).toBe(true);

    await act(async () => {
      slowSilent.resolve({ files: [initialItem] });
      await Promise.resolve();
    });
    await flushPromises();
    expect(readChecked()).toBe(true);

    // 4. Local status toggle committed while a silent refresh is in flight must not be overwritten by the stale passive response.
    const staleBeforeToggle = createDeferred<{ files: AuthFileItem[] }>();
    const disabledItem = { ...file, disabled: true, unavailable: false, status: 'active' };
    mocks.authFilesList.mockReturnValueOnce(staleBeforeToggle.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(5);

    let currentBackendItem = enabledItem;
    mocks.authFilesLookup.mockImplementation(async () => [currentBackendItem]);
    mocks.authFilesSetStatus.mockImplementationOnce(async () => {
      currentBackendItem = disabledItem;
      return {
        status: 'ok',
        disabled: true,
        mutationScope: 'credential',
      };
    });
    await act(async () => {
      readCard().findByType(ToggleSwitch).props.onChange(false);
      await Promise.resolve();
    });
    await flushPromises();
    await flushPromises();
    expect(readChecked()).toBe(false);
    expect(mocks.authFilesSetStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      staleBeforeToggle.resolve({ files: [enabledItem] });
      await Promise.resolve();
    });
    await flushPromises();
    expect(readChecked()).toBe(false);
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });
  it('keeps manual loading clean during overlapping passive triggers and rejects stale passive responses after switching CPA connection', async () => {
    vi.useFakeTimers();
    mocks.useRealAuthFilesData = true;
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: '',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: false,
    };
    const connAFile = {
      ...makeCodexFile('conn-a.json', 'auth-a', 'conn-a@example.com'),
      id: 'conn-a.json',
      disabled: true,
    };
    const connBFile = {
      ...makeCodexFile('conn-b.json', 'auth-b', 'conn-b@example.com'),
      id: 'conn-b.json',
      disabled: false,
    };
    mocks.authFilesList.mockResolvedValueOnce({ files: [connAFile] });

    const renderer = await renderAccountsPage();
    await flushPromises();

    // 1. Trigger manual Refresh, then fire 60s passive poll while manual Refresh is still pending.
    const manualRefresh = createDeferred<{ files: AuthFileItem[] }>();
    const enabledConnA = { ...connAFile, disabled: false };
    mocks.authFilesList.mockReturnValueOnce(manualRefresh.promise);
    await act(async () => {
      findButtonByText(renderer, 'common.refresh').props.onClick();
      await Promise.resolve();
    });
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(true);
    expect(mocks.authFilesList).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(2);
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(true);

    await act(async () => {
      manualRefresh.resolve({ files: [enabledConnA] });
      await Promise.resolve();
    });
    await flushPromises();
    expect(findButtonByText(renderer, 'common.refresh').props.disabled).toBe(false);
    expect(
      findAccountCardByKey(renderer, getAuthFileSelectionKey(connAFile))
        .findByType(ToggleSwitch)
        .findByType('input').props.checked
    ).toBe(true);

    // 2. Start passive refresh on connection A, switch to connection B, then resolve stale A response.
    const staleConnAPassive = createDeferred<{ files: AuthFileItem[] }>();
    mocks.authFilesList
      .mockReturnValueOnce(staleConnAPassive.promise)
      .mockResolvedValueOnce({ files: [connBFile] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.authFilesList).toHaveBeenCalledTimes(3);

    mocks.apiBase = 'http://cpa-b.local:8317';
    mocks.managementKey = 'manager-key-b';
    await act(async () => {
      renderer.update(<AccountsPage />);
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.authFilesList).toHaveBeenCalledTimes(4);
    expect(
      findAccountCardByKey(renderer, getAuthFileSelectionKey(connBFile))
        .findByType(ToggleSwitch)
        .findByType('input').props.checked
    ).toBe(true);

    await act(async () => {
      staleConnAPassive.resolve({ files: [connAFile] });
      await Promise.resolve();
    });
    await flushPromises();
    expect(
      findAccountCardByKey(renderer, getAuthFileSelectionKey(connBFile))
        .findByType(ToggleSwitch)
        .findByType('input').props.checked
    ).toBe(true);
    expect(
      renderer.root.findAllByProps({ 'data-account-card': getAuthFileSelectionKey(connAFile) })
    ).toHaveLength(0);
    expect(mocks.authFilesSetStatus).not.toHaveBeenCalled();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });
  it('prevents a superseded slow passive inspection cycle from triggering a duplicate auth-file refresh', async () => {
    vi.useFakeTimers();
    let visibilityState: DocumentVisibilityState = 'visible';
    const documentEvents = new EventTarget();
    vi.stubGlobal('document', {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: documentEvents.addEventListener.bind(documentEvents),
      removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    });
    mocks.useRealAuthFilesData = true;
    mocks.location = { pathname: '/accounts', search: '?layout=grid' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: true,
      serverCodexInspectionAvailable: true,
    };
    const file = makeCodexFile('overlap-passive.json', 'auth-overlap', 'overlap@example.com');
    mocks.authFilesList
      .mockResolvedValueOnce({ files: [{ ...file, disabled: true }] })
      .mockResolvedValueOnce({ files: [{ ...file, disabled: false }] });
    const slowInspectionCycle1 = createDeferred<{ items: CodexInspectionRun[] }>();
    mocks.listCodexInspectionRuns
      .mockResolvedValueOnce({ items: [] })
      .mockReturnValueOnce(slowInspectionCycle1.promise)
      .mockResolvedValueOnce({ items: [] });
    mocks.getActiveQuotaCooldowns.mockResolvedValue([]);

    const renderer = await renderAccountsPage();
    await flushPromises();
    expect(mocks.authFilesList).toHaveBeenCalledTimes(1);

    // Cycle 1 starts on 60s timer and stalls in listCodexInspectionRuns.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.listCodexInspectionRuns).toHaveBeenCalledTimes(2);
    expect(mocks.authFilesList).toHaveBeenCalledTimes(1);

    // Cycle 2 runs on visibility return and finishes auth-file refresh cleanly.
    visibilityState = 'hidden';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    visibilityState = 'visible';
    await act(async () => {
      documentEvents.dispatchEvent(new Event('visibilitychange'));
    });
    await flushPromises();
    expect(mocks.authFilesList).toHaveBeenCalledTimes(2);
    expect(
      findAccountCardByKey(renderer, getAuthFileSelectionKey(file))
        .findByType(ToggleSwitch)
        .findByType('input').props.checked
    ).toBe(true);

    // Late resolution of superseded Cycle 1 must NOT trigger a duplicate auth-file list call.
    await act(async () => {
      slowInspectionCycle1.resolve({ items: [] });
      await Promise.resolve();
    });
    await flushPromises();
    expect(mocks.authFilesList).toHaveBeenCalledTimes(2);
  });
  it('synchronizes automatic inspection credential mutations once after completion', async () => {
    vi.useFakeTimers();
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const runningRun: CodexInspectionRun = {
      id: 17,
      triggerType: 'schedule',
      status: 'running',
      startedAtMs: 1_000,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 1,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 0,
      enableCount: 0,
      reauthCount: 0,
      keepCount: 0,
      createdAtMs: 1_000,
      updatedAtMs: 1_000,
    };
    const completedRun: CodexInspectionRun = {
      ...runningRun,
      status: 'completed',
      finishedAtMs: 2_000,
      disabledCount: 0,
      enabledCount: 1,
      enableCount: 1,
      updatedAtMs: 2_000,
    };
    mocks.listCodexInspectionRuns
      .mockResolvedValueOnce({ items: [runningRun] })
      .mockResolvedValue({ items: [completedRun] });
    mocks.getCodexInspectionRun.mockResolvedValue({
      run: completedRun,
      results: [
        {
          id: 31,
          runId: completedRun.id,
          accountKey: 'codex.json\u0000auth-1',
          fileName: 'codex.json',
          displayAccount: 'codex@example.com',
          authIndex: 'auth-1',
          provider: 'codex',
          disabled: false,
          status: 'success',
          state: 'healthy',
          action: 'enable',
          actionReason: 'quota recovered',
          actionStatus: 'success',
          executedAction: 'enable',
          statusCode: 200,
          isQuota: false,
          createdAtMs: 2_000,
        },
      ],
    });

    await renderAccountsPage();
    await flushPromises();
    expect(mocks.loadFiles).toHaveBeenCalledTimes(1);
    expect(mocks.getActiveQuotaCooldowns).not.toHaveBeenCalled();
    expect(mocks.listAccountActionCandidates).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(3);
    expect(mocks.loadFiles).toHaveBeenLastCalledWith({ silent: true });
    expect(
      mocks.loadFiles.mock.calls.filter(([options]) => options?.throwOnError === true)
    ).toHaveLength(1);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
  });
  it.each(['files', 'cooldowns', 'actions'] as const)(
    'retries automatic inspection credential synchronization after a transient %s reload failure',
    async (failedArtifact) => {
      vi.useFakeTimers();
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: false,
        serverCodexInspectionAvailable: true,
      };
      const runningRun: CodexInspectionRun = {
        id: 18,
        triggerType: 'schedule',
        status: 'running',
        startedAtMs: 1_000,
        totalFiles: 1,
        probeSetCount: 1,
        sampledCount: 1,
        disabledCount: 1,
        enabledCount: 0,
        deleteCount: 0,
        disableCount: 0,
        enableCount: 0,
        reauthCount: 0,
        keepCount: 0,
        createdAtMs: 1_000,
        updatedAtMs: 1_000,
      };
      const completedRun: CodexInspectionRun = {
        ...runningRun,
        status: 'completed',
        finishedAtMs: 2_000,
        disabledCount: 0,
        enabledCount: 1,
        enableCount: 1,
        updatedAtMs: 2_000,
      };
      mocks.listCodexInspectionRuns
        .mockResolvedValueOnce({ items: [runningRun] })
        .mockResolvedValue({ items: [completedRun] });
      mocks.getCodexInspectionRun.mockResolvedValue({
        run: completedRun,
        results: [
          {
            id: 32,
            runId: completedRun.id,
            accountKey: 'codex.json\u0000auth-1',
            fileName: 'codex.json',
            displayAccount: 'codex@example.com',
            authIndex: 'auth-1',
            provider: 'codex',
            disabled: false,
            status: 'success',
            state: 'healthy',
            action: 'enable',
            actionReason: 'quota recovered',
            actionStatus: 'success',
            executedAction: 'enable',
            statusCode: 200,
            isQuota: false,
            createdAtMs: 2_000,
          },
        ],
      });

      await renderAccountsPage();
      await flushPromises();
      expect(mocks.loadFiles).toHaveBeenCalledTimes(1);
      if (failedArtifact === 'files') {
        mocks.loadFiles.mockRejectedValueOnce(new Error('temporary auth-file list failure'));
      } else if (failedArtifact === 'cooldowns') {
        mocks.getActiveQuotaCooldowns.mockRejectedValueOnce(
          new Error('temporary cooldown list failure')
        );
      } else {
        mocks.listAccountActionCandidates.mockRejectedValueOnce(
          new Error('temporary action-candidate list failure')
        );
      }

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await flushPromises();
      expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
      expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await flushPromises();
      expect(mocks.loadFiles).toHaveBeenCalledTimes(3);
      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(2);
      expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await flushPromises();
      expect(mocks.loadFiles).toHaveBeenCalledTimes(4);
      expect(mocks.loadFiles).toHaveBeenLastCalledWith({ silent: true });
      expect(
        mocks.loadFiles.mock.calls.filter(([options]) => options?.throwOnError === true)
      ).toHaveLength(2);
      expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(2);
      expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(2);
    }
  );
  it('ignores passive historical mutations but synchronizes an explicit historical action once', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=server' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const historicalRun: CodexInspectionRun = {
      id: 1,
      triggerType: 'manual',
      status: 'completed',
      startedAtMs: 1_000,
      finishedAtMs: 2_000,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 1,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 1,
      enableCount: 0,
      reauthCount: 0,
      keepCount: 0,
      createdAtMs: 1_000,
      updatedAtMs: 2_000,
    };
    const latestRun: CodexInspectionRun = {
      ...historicalRun,
      id: 2,
      startedAtMs: 3_000,
      finishedAtMs: 4_000,
      createdAtMs: 3_000,
      updatedAtMs: 4_000,
    };
    const historicalSnapshot: CredentialInspectionSnapshot = {
      ...makeInspectionSnapshot(
        mocks.files,
        [
          {
            runId: historicalRun.id,
            action: 'disable',
            actionStatus: 'success',
            executedAction: 'disable',
          },
        ],
        2_000
      ),
      runs: [latestRun, historicalRun],
    };

    await renderAccountsPage();
    await flushPromises();
    expect(mocks.loadFiles).toHaveBeenCalledTimes(1);

    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(historicalSnapshot);
      await Promise.resolve();
    });
    expect(mocks.loadFiles).toHaveBeenCalledTimes(1);

    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged(undefined, historicalSnapshot);
    });
    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);

    await act(async () => {
      mocks.lastHealthWorkspaceProps?.onSnapshotChange(historicalSnapshot);
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged(undefined, historicalSnapshot);
    });
    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(1);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(1);
  });
  it('retries a failed explicit historical action synchronization after returning to accounts', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=server' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const historicalRun: CodexInspectionRun = {
      id: 21,
      triggerType: 'manual',
      status: 'completed',
      startedAtMs: 1_000,
      finishedAtMs: 2_000,
      totalFiles: 1,
      probeSetCount: 1,
      sampledCount: 1,
      disabledCount: 1,
      enabledCount: 0,
      deleteCount: 0,
      disableCount: 1,
      enableCount: 0,
      reauthCount: 0,
      keepCount: 0,
      createdAtMs: 1_000,
      updatedAtMs: 2_000,
    };
    const latestRun: CodexInspectionRun = {
      ...historicalRun,
      id: 22,
      startedAtMs: 3_000,
      finishedAtMs: 4_000,
      createdAtMs: 3_000,
      updatedAtMs: 4_000,
    };
    const historicalSnapshot: CredentialInspectionSnapshot = {
      ...makeInspectionSnapshot(
        mocks.files,
        [
          {
            runId: 21,
            action: 'disable',
            actionStatus: 'success',
            executedAction: 'disable',
          },
        ],
        2_000
      ),
      runs: [latestRun, historicalRun],
    };

    const renderer = await renderAccountsPage();
    await flushPromises();
    mocks.loadFiles.mockRejectedValueOnce(new Error('temporary auth-file list failure'));

    await act(async () => {
      try {
        await mocks.lastHealthWorkspaceProps?.onCredentialsChanged(undefined, historicalSnapshot);
      } catch {
        // The mutation succeeded, but Accounts reports the failed synchronization to its caller.
      }
    });
    expect(mocks.loadFiles).toHaveBeenCalledTimes(2);

    await act(async () => {
      await findHostButtonByText(renderer, 'accounts.tab_accounts').props.onClick();
    });
    await flushPromises();

    expect(mocks.loadFiles).toHaveBeenCalledTimes(3);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(2);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(2);
  });
  it('does not acknowledge a newer inspection mutation after its overlapping reload fails', async () => {
    mocks.location = { pathname: '/accounts', search: '?view=health&healthMode=server' };
    mocks.panelFeatureAvailability = {
      checking: false,
      managerServiceBase: 'http://manager.local:18317',
      requestMonitoringAvailable: false,
      serverCodexInspectionAvailable: true,
    };
    const firstReload = createDeferred<undefined>();
    const secondReload = createDeferred<undefined>();
    mocks.loadFiles
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(firstReload.promise)
      .mockReturnValueOnce(secondReload.promise);

    const makeMutationSnapshot = (
      runId: number,
      resultId: number,
      finishedAtMs: number
    ): CredentialInspectionSnapshot => {
      const run: CodexInspectionRun = {
        id: runId,
        triggerType: 'manual',
        status: 'completed',
        startedAtMs: finishedAtMs - 1_000,
        finishedAtMs,
        totalFiles: 1,
        probeSetCount: 1,
        sampledCount: 1,
        disabledCount: 1,
        enabledCount: 0,
        deleteCount: 0,
        disableCount: 1,
        enableCount: 0,
        reauthCount: 0,
        keepCount: 0,
        createdAtMs: finishedAtMs - 1_000,
        updatedAtMs: finishedAtMs,
      };
      return {
        ...makeInspectionSnapshot(
          mocks.files,
          [
            {
              id: resultId,
              runId,
              action: 'disable',
              actionStatus: 'success',
              executedAction: 'disable',
            },
          ],
          finishedAtMs
        ),
        runs: [run],
      };
    };
    const firstSnapshot = makeMutationSnapshot(31, 311, 2_000);
    const secondSnapshot = makeMutationSnapshot(32, 321, 3_000);

    await renderAccountsPage();
    await flushPromises();

    let firstSynchronization!: Promise<void>;
    act(() => {
      firstSynchronization = Promise.resolve(
        mocks.lastHealthWorkspaceProps?.onCredentialsChanged(undefined, firstSnapshot)
      );
    });
    await flushPromises();

    let secondSynchronization!: Promise<void>;
    act(() => {
      secondSynchronization = Promise.resolve(
        mocks.lastHealthWorkspaceProps?.onCredentialsChanged(undefined, secondSnapshot)
      );
    });
    await flushPromises();
    expect(mocks.loadFiles).toHaveBeenCalledTimes(3);

    await act(async () => {
      secondReload.reject(new Error('newer reload failed'));
      try {
        await secondSynchronization;
      } catch {
        // The newer snapshot remains pending and must be retried below.
      }
    });
    await act(async () => {
      firstReload.resolve(undefined);
      await firstSynchronization;
    });

    await act(async () => {
      await mocks.lastHealthWorkspaceProps?.onCredentialsChanged(undefined, secondSnapshot);
    });

    expect(mocks.loadFiles).toHaveBeenCalledTimes(4);
    expect(mocks.getActiveQuotaCooldowns).toHaveBeenCalledTimes(3);
    expect(mocks.listAccountActionCandidates).toHaveBeenCalledTimes(3);
  });

  describe('inline priority editing', () => {
    it('enters inline editing on priority click and saves valid change on blur', async () => {
      const renderer = await renderAccountsPage();
      const targetFile = mocks.files[0];
      const targetSelectionKey = `codex.json\u0000auth-1`;

      const trigger = renderer.root.findByProps({
        'data-account-priority-trigger': targetSelectionKey,
      });
      expect(trigger.props['aria-label']).toContain('0');

      const stopPropagation = vi.fn();
      await act(async () => {
        trigger.props.onClick({ stopPropagation });
      });
      expect(stopPropagation).toHaveBeenCalled();

      const input = renderer.root.findByProps({
        'data-account-priority-input': targetSelectionKey,
      });
      expect(input.props.value).toBe('0');

      await act(async () => {
        input.props.onChange({ target: { value: '88' } });
      });

      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await input.props.onBlur({ currentTarget: { value: '88' } });
      });

      expect(mocks.batchPatchFields).toHaveBeenCalledWith(
        [getAuthFilePatchTarget(targetFile)],
        { priority: 88 }
      );
      expect(
        renderer.root.findAllByProps({ 'data-account-priority-input': targetSelectionKey }).length
      ).toBe(0);
    });

    it('handles Enter key to blur and Escape key to cancel editing without saving', async () => {
      const renderer = await renderAccountsPage();
      const targetSelectionKey = `codex.json\u0000auth-1`;

      const trigger = renderer.root.findByProps({
        'data-account-priority-trigger': targetSelectionKey,
      });
      await act(async () => {
        trigger.props.onClick({ stopPropagation: vi.fn() });
      });

      const input = renderer.root.findByProps({
        'data-account-priority-input': targetSelectionKey,
      });

      // Test Enter key
      const preventDefaultEnter = vi.fn();
      const blurMock = vi.fn();
      await act(async () => {
        input.props.onKeyDown({
          key: 'Enter',
          stopPropagation: vi.fn(),
          preventDefault: preventDefaultEnter,
          currentTarget: { blur: blurMock },
        });
      });
      expect(preventDefaultEnter).toHaveBeenCalled();
      expect(blurMock).toHaveBeenCalled();

      // Test Escape key
      const preventDefaultEscape = vi.fn();
      const onBlur = input.props.onBlur;
      mocks.batchPatchFields.mockClear();
      await act(async () => {
        input.props.onKeyDown({
          key: 'Escape',
          stopPropagation: vi.fn(),
          preventDefault: preventDefaultEscape,
        });
        await onBlur({ currentTarget: { value: '999' } });
      });
      expect(preventDefaultEscape).toHaveBeenCalled();
      expect(mocks.batchPatchFields).not.toHaveBeenCalled();
      expect(
        renderer.root.findAllByProps({ 'data-account-priority-input': targetSelectionKey }).length
      ).toBe(0);
    });

    it('rejects invalid priority input on blur and shows notification', async () => {
      const renderer = await renderAccountsPage();
      const targetSelectionKey = `codex.json\u0000auth-1`;

      const trigger = renderer.root.findByProps({
        'data-account-priority-trigger': targetSelectionKey,
      });
      await act(async () => {
        trigger.props.onClick({ stopPropagation: vi.fn() });
      });

      const input = renderer.root.findByProps({
        'data-account-priority-input': targetSelectionKey,
      });
      await act(async () => {
        input.props.onChange({ target: { value: 'not-a-number' } });
      });

      mocks.batchPatchFields.mockClear();
      mocks.showNotification.mockClear();

      await act(async () => {
        await input.props.onBlur({ currentTarget: { value: 'not-a-number' } });
      });

      expect(mocks.batchPatchFields).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith('accounts.priority_invalid', 'error');
      expect(
        renderer.root.findAllByProps({ 'data-account-priority-input': targetSelectionKey }).length
      ).toBe(0);
    });

    it('does not trigger network save when blurred with unchanged priority', async () => {
      const renderer = await renderAccountsPage();
      const targetSelectionKey = `codex.json\u0000auth-1`;

      const trigger = renderer.root.findByProps({
        'data-account-priority-trigger': targetSelectionKey,
      });
      await act(async () => {
        trigger.props.onClick({ stopPropagation: vi.fn() });
      });

      const input = renderer.root.findByProps({
        'data-account-priority-input': targetSelectionKey,
      });

      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await input.props.onBlur({ currentTarget: { value: '0' } });
      });

      expect(mocks.batchPatchFields).not.toHaveBeenCalled();
      expect(
        renderer.root.findAllByProps({ 'data-account-priority-input': targetSelectionKey }).length
      ).toBe(0);
    });
  });

  describe('codex reset credits presentation in quota track header', () => {
    it('displays reset credits on the first quota window header when available', async () => {
      const targetFile = mocks.files[0];
      const targetSelectionKey = `codex.json\u0000auth-1`;
      const now = Date.now();

      mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(targetFile, {
        status: 'success',
        windows: [
          makeCodexQuotaWindow({
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 1,
            resetLabel: '3d',
            resetAtMs: now + 3 * 86400 * 1000,
          }),
          makeCodexQuotaWindow({
            id: 'weekly',
            label: 'Weekly',
            usedPercent: 10,
            resetLabel: '5d',
            resetAtMs: now + 5 * 86400 * 1000,
          }),
        ],
        rateLimitResetCreditsAvailableCount: 2,
        rateLimitResetCredits: [
          {
            id: 'credit-1',
            status: 'active',
            grantedAt: new Date(now - 86400 * 1000).toISOString(),
            expiresAt: new Date(now + 3 * 86400 * 1000).toISOString(),
          },
        ],
      });

      const renderer = await renderAccountsPage();
      const resetCreditsNodes = renderer.root.findAllByProps({
        'data-account-reset-credits': targetSelectionKey,
      });

      expect(resetCreditsNodes).toHaveLength(1);
      const node = resetCreditsNodes[0];
      expect(readText(node.props.children)).toContain('2');
      expect(node.props.title).toBeUndefined();
      expect(node.props.role).toBeUndefined();
      expect(node.props.tabIndex).toBeUndefined();
      expect(node.props.onClick).toBeUndefined();
      expect(node.props.onKeyDown).toBeUndefined();
    });

    it('does not display reset credits when count is 0 or null', async () => {
      const targetFile = mocks.files[0];
      const targetSelectionKey = `codex.json\u0000auth-1`;

      mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(targetFile, {
        status: 'success',
        windows: [
          makeCodexQuotaWindow({
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 10,
          }),
        ],
        rateLimitResetCreditsAvailableCount: 0,
        rateLimitResetCredits: [],
      });

      const renderer = await renderAccountsPage();
      const resetCreditsNodes = renderer.root.findAllByProps({
        'data-account-reset-credits': targetSelectionKey,
      });

      expect(resetCreditsNodes).toHaveLength(0);
    });

    it('clicking table quota detail trigger opens credential detail drawer with quota tab', async () => {
      const targetFile = mocks.files[0];
      const targetSelectionKey = `codex.json\u0000auth-1`;
      const now = Date.now();

      mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(targetFile, {
        status: 'success',
        windows: [
          makeCodexQuotaWindow({
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 10,
          }),
        ],
        rateLimitResetCreditsAvailableCount: 2,
        rateLimitResetCredits: [
          {
            id: 'credit-1',
            status: 'available',
            grantedAt: new Date(now - 86400 * 1000).toISOString(),
            expiresAt: new Date(now + 2 * 86400 * 1000).toISOString(),
          },
        ],
      });

      const renderer = await renderAccountsPage();
      const resetCreditsNodes = renderer.root.findAllByProps({
        'data-account-reset-credits': targetSelectionKey,
      });

      expect(resetCreditsNodes).toHaveLength(1);

      const quotaTrigger = renderer.root.findByProps({
        'data-account-detail-trigger': 'quota',
      });
      await act(async () => {
        quotaTrigger.props.onClick({ stopPropagation: vi.fn() });
        await Promise.resolve();
      });
      await flushPromises();

      expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
      expect(mocks.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          search: expect.stringContaining('tab=quota'),
        }),
        expect.anything()
      );
    });

    it('includes reset credit count in table quota trigger and grid shortcut accessible names without nested buttons', async () => {
      const targetFile = mocks.files[0];
      const targetSelectionKey = `codex.json\u0000auth-1`;
      const now = Date.now();

      mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(targetFile, {
        status: 'success',
        windows: [
          makeCodexQuotaWindow({
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 10,
          }),
        ],
        rateLimitResetCreditsAvailableCount: 2,
        rateLimitResetCredits: [
          {
            id: 'credit-1',
            status: 'available',
            grantedAt: new Date(now - 86400 * 1000).toISOString(),
            expiresAt: new Date(now + 2 * 86400 * 1000).toISOString(),
          },
        ],
      });

      // 1. Table view: quota trigger accessible name includes count 2 and reset record label
      mocks.location = { pathname: '/accounts', search: '?layout=table' };
      const renderer = await renderAccountsPage();

      const quotaTrigger = renderer.root.findByProps({
        'data-account-detail-trigger': 'quota',
      });
      expect(quotaTrigger.props['aria-label']).toContain('2');
      expect(quotaTrigger.props['aria-label']).toContain('accounts.detail_quota_reset_records');

      // Table visual indicator is not an interactive button (no nested buttons)
      const tableIndicator = renderer.root.findByProps({
        'data-account-reset-credits': targetSelectionKey,
      });
      expect(tableIndicator.props.role).toBeUndefined();
      expect(tableIndicator.props.onClick).toBeUndefined();

      // 2. Grid view: grid reset shortcut accessible name includes count 2
      mocks.location = { pathname: '/accounts', search: '?layout=grid' };
      await act(async () => {
        renderer.update(<AccountsPage />);
        await Promise.resolve();
      });

      const gridShortcut = renderer.root.findByProps({
        role: 'button',
        'data-account-reset-credits': targetSelectionKey,
      });
      expect(gridShortcut.props['aria-label']).toContain('2');
      expect(gridShortcut.props['aria-label']).toContain('accounts.detail_quota_reset_records');
    });

    it('reproduces quota usage and forecast retention after opening quota tab', async () => {
      const now = 1788940000000;
      vi.setSystemTime(now);

      const targetFile = mocks.files[0];
      const targetSelectionKey = `codex.json\u0000auth-1`;

      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };

      mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(targetFile, {
        status: 'success',
        fetchedAtMs: now,
        windows: [
          makeCodexQuotaWindow({
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 50,
            resetLabel: '3h',
            resetAtMs: now + 3 * 3600 * 1000,
          }),
        ],
        rateLimitResetCreditsAvailableCount: 2,
        rateLimitResetCredits: [
          {
            id: 'credit-1',
            status: 'available',
            grantedAt: new Date(now - 86400 * 1000).toISOString(),
            expiresAt: new Date(now + 2 * 86400 * 1000).toISOString(),
          },
        ],
      });

      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        return {
          generated_at_ms: now,
          items: request.windows.map((w: any) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 40,
            success_calls: 40,
            failure_calls: 0,
            total_tokens: 30000,
            total_cost: 0.75,
            success_rate: 100,
            last_seen_ms: now - 1000,
            sync_status: 'ready',
            scope_match_status: 'complete',
            unmatched_requests: 0,
          })),
        };
      });

      vi.mocked(accountQuotaSnapshotApi.query).mockImplementation(async (_base, _key, accounts) => {
        return {
          generated_at_ms: now,
          items: accounts.map((acc) => ({
            row_key: acc.row_key,
            account_key: acc.row_key,
            provider: acc.provider,
            windows: [
              {
                provider_window_id: 'five-hour',
                window_kind: 'five_hour',
                window_mode: 'fixed',
                model_scope_kind: 'all',
                source: 'api_query',
                observed_at_ms: now - 500,
                boundary_accuracy: 'exact',
                cycle_start_ms: now - 2 * 3600 * 1000,
                cycle_end_ms: now + 3 * 3600 * 1000,
                duration_seconds: 5 * 3600,
                used_percent: 50,
                remaining_percent: 50,
                relationship_kind: 'concurrent_subwindow',
                container_provider_window_id: undefined,
                stale: false,
                logical_window_id: 101,
                activation_generation: 1,
                availability: 'active',
                first_seen_at_ms: now - 5 * 3600 * 1000,
                last_seen_at_ms: now - 500,
                current_cycle: {
                  id: 301,
                  activation_id: 201,
                  state: 'active',
                  scheduled_start_ms: now - 2 * 3600 * 1000,
                  scheduled_end_ms: now + 3 * 3600 * 1000,
                  actual_start_ms: now - 2 * 3600 * 1000,
                  duration_seconds: 5 * 3600,
                  boundary_accuracy: 'exact',
                  parent_cycle_id: undefined,
                  forecast_eligible: true,
                },
                previous_cycle: undefined,
              },
              {
                provider_window_id: 'weekly',
                window_kind: 'weekly',
                window_mode: 'fixed',
                model_scope_kind: 'all',
                source: 'api_query',
                observed_at_ms: now - 500,
                boundary_accuracy: 'exact',
                cycle_start_ms: now - 3 * 86400 * 1000,
                cycle_end_ms: now + 4 * 86400 * 1000,
                duration_seconds: 7 * 86400,
                used_percent: 25,
                remaining_percent: 75,
                relationship_kind: 'concurrent_subwindow',
                container_provider_window_id: undefined,
                stale: false,
                logical_window_id: 102,
                activation_generation: 1,
                availability: 'active',
                first_seen_at_ms: now - 7 * 86400 * 1000,
                last_seen_at_ms: now - 500,
                current_cycle: {
                  id: 302,
                  activation_id: 202,
                  state: 'active',
                  scheduled_start_ms: now - 3 * 86400 * 1000,
                  scheduled_end_ms: now + 4 * 86400 * 1000,
                  actual_start_ms: now - 3 * 86400 * 1000,
                  duration_seconds: 7 * 86400,
                  boundary_accuracy: 'exact',
                  parent_cycle_id: undefined,
                  forecast_eligible: true,
                },
                previous_cycle: undefined,
              },
            ],
          })),
        };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      const cardBefore = renderer.root.findByProps({ 'data-account-card': targetSelectionKey });
      const textBefore = readText(cardBefore);
      expect(textBefore).toContain('$0.75');
      expect(textBefore).toContain('$1.50');

      const quotaTrigger = renderer.root.findByProps({
        'data-account-detail-trigger': 'quota',
      });

      await act(async () => {
        quotaTrigger.props.onClick({ stopPropagation: vi.fn() });
        await Promise.resolve();
      });
      await flushPromises();

      expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();

      const cardAfter = renderer.root.findByProps({ 'data-account-card': targetSelectionKey });
      const textAfter = readText(cardAfter);
      expect(textAfter).toContain('$0.75');
      expect(textAfter).toContain('$1.50');
    });

    it('switches between list mode and grid card mode via toolbar switcher', async () => {
      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(renderer.root.findAllByProps({ 'data-account-list-header': 'true' }).length).toBe(1);

      const gridButtons = renderer.root.findAll((node) =>
        node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
      );
      expect(gridButtons.length).toBeGreaterThan(0);

      await act(async () => {
        gridButtons[0].props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(renderer.root.findAllByProps({ 'data-account-list-header': 'true' }).length).toBe(0);

      const tableButtons = renderer.root.findAll((node) =>
        node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_table'
      );
      expect(tableButtons.length).toBeGreaterThan(0);

      await act(async () => {
        tableButtons[0].props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(renderer.root.findAllByProps({ 'data-account-list-header': 'true' }).length).toBe(1);
      const scroller = renderer.root.findAll((node) =>
        typeof node.props?.className === 'string' &&
        node.props.className.includes('tableScroller')
      );
      expect(scroller.length).toBeGreaterThan(0);
    });

    it('automatically switches to card grid mode and hides the mode switcher on compact screens', async () => {
      vi.stubGlobal('window', {
        ...(typeof window !== 'undefined' ? window : {}),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        matchMedia: vi.fn().mockImplementation((query: string) => ({
          matches: query.includes('1024px'),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(renderer.root.findAllByProps({ 'data-account-list-header': 'true' }).length).toBe(0);

      const cards = renderer.root.findAll((node) =>
        typeof node.props?.className === 'string' &&
        node.props.className.includes('accountGridCard')
      );
      expect(cards.length).toBeGreaterThan(0);

      const modeButtons = renderer.root.findAll(
        (node) =>
          node.type === 'button' &&
          (node.props['aria-label'] === 'accounts.view_mode_grid' ||
            node.props['aria-label'] === 'accounts.view_mode_table')
      );
      expect(modeButtons.length).toBe(0);
    });

    it('renders rich card presentation in grid mode including notes, traffic stats, and health status', async () => {
      mocks.files = [
        {
          ...makeCodexFile('prod.json', 'auth-prod', 'prod@example.com'),
          note: '生产备用账号',
          priority: 50,
          recent_requests: [{ success: 12, failed: 1 }],
        },
      ];

      const renderer = await renderAccountsPage();
      await flushPromises();

      const gridButtons = renderer.root.findAll(
        (node) =>
          node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
      );
      expect(gridButtons.length).toBeGreaterThan(0);

      await act(async () => {
        gridButtons[0].props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      const cards = renderer.root.findAll(
        (node) => node.type === 'article' && typeof node.props['data-account-card'] === 'string'
      );
      expect(cards.length).toBe(1);

      const cardText = readText(cards[0]);
      expect(cardText).toContain('生产备用账号');
      expect(cardText).toContain('accounts.col_priority 50');
      expect(
        cards[0].findAllByProps({
          'data-account-priority-trigger': getAuthFileSelectionKey(mocks.files[0]),
        }).length
      ).toBe(1);

      const recentStatusSection = cards[0].findByProps({
        'data-account-grid-recent-status': getAuthFileSelectionKey(mocks.files[0]),
      });
      expect(recentStatusSection).toBeTruthy();
      const historySection = cards[0].findByProps({
        'data-account-detail-trigger': 'history',
      });
      expect(cards[0].children.indexOf(historySection)).toBeLessThan(
        cards[0].children.indexOf(recentStatusSection)
      );
      expect(readText(recentStatusSection)).toContain('accounts.detail_overview_recent_status_title');
      const recentStatusBar = recentStatusSection.findByType(ProviderStatusBar);
      expect(recentStatusBar.props.statusData.totalSuccess).toBe(12);
      expect(recentStatusBar.props.statusData.totalFailure).toBe(1);
    });

    it('supports inline editing of card note and handles empty note placeholder', async () => {
      const fileWithoutNote = {
        ...makeCodexFile('empty-note.json', 'auth-empty', 'empty@example.com'),
        note: '',
      };
      mocks.files = [fileWithoutNote];

      const renderer = await renderAccountsPage();
      await flushPromises();

      const gridButton = renderer.root.find(
        (node) =>
          node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
      );
      await act(async () => {
        gridButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      const targetKey = getAuthFileSelectionKey(fileWithoutNote);
      const trigger = renderer.root.findByProps({
        'data-account-note-trigger': targetKey,
      });
      expect(trigger).toBeTruthy();
      expect(readText(trigger)).toContain('accounts.note_placeholder_empty');

      const stopPropagation = vi.fn();
      await act(async () => {
        trigger.props.onClick({ stopPropagation });
      });
      expect(stopPropagation).toHaveBeenCalled();

      const input = renderer.root.findByProps({
        'data-account-note-input': targetKey,
      });
      expect(input.props.value).toBe('');

      await act(async () => {
        input.props.onChange({ target: { value: '研发VIP专席' } });
      });

      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await input.props.onBlur({ currentTarget: { value: '研发VIP专席' } });
      });

      expect(mocks.batchPatchFields).toHaveBeenCalledWith(
        [getAuthFilePatchTarget(fileWithoutNote)],
        { note: '研发VIP专席' }
      );
      expect(
        renderer.root.findAllByProps({ 'data-account-note-input': targetKey }).length
      ).toBe(0);
    });

    it('renders note in read-only mode without button affordance for runtime-only credentials', async () => {
      const runtimeFile = {
        ...makeCodexFile('runtime-note.json', 'auth-runtime', 'runtime@example.com'),
        note: '运行时只读备注',
        runtimeOnly: true,
      };
      mocks.files = [runtimeFile];

      const renderer = await renderAccountsPage();
      await flushPromises();

      const gridButton = renderer.root.find(
        (node) =>
          node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
      );
      await act(async () => {
        gridButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      const targetKey = getAuthFileSelectionKey(runtimeFile);
      const editableTriggers = renderer.root.findAllByProps({
        'data-account-note-trigger': targetKey,
      });
      expect(editableTriggers).toHaveLength(0);

      const card = findAccountCardByKey(renderer, targetKey);
      expect(readText(card)).toContain('运行时只读备注');

      const noteRows = card.findAll(
        (node) =>
          typeof node.props.className === 'string' &&
          node.props.className.includes('accountGridCardNoteRow')
      );
      expect(noteRows.length).toBeGreaterThan(0);
      const noteRow = noteRows[0];
      expect(noteRow.props.role).toBeUndefined();
      expect(noteRow.props.tabIndex).toBeUndefined();
      expect(noteRow.props.onClick).toBeUndefined();
      expect(noteRow.props.onKeyDown).toBeUndefined();
      expect(noteRow.props.title).not.toContain('accounts.note_edit');
    });

    it('queries list window usage only for the selected main list quota windows (max 4 in Table)', async () => {
      const file = makeCodexFile('codex-multi.json', 'auth-multi', 'multi@example.com');
      mocks.files = [file];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const now = Date.now();
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(file, {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 40,
              resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
              resetAtMs: now + 3 * 3600 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
              cycleStartMs: now - 2 * 3600 * 1000,
              cycleEndMs: now + 3 * 3600 * 1000,
              windowMode: 'fixed',
              kind: 'five_hour',
              modelScope: CODEX_MAIN_SCOPE,
            },
            {
              id: 'weekly',
              label: 'Weekly',
              usedPercent: 30,
              resetLabel: new Date(now + 4 * 86400 * 1000).toISOString(),
              resetAtMs: now + 4 * 86400 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 7 * 86400,
              cycleStartMs: now - 3 * 86400 * 1000,
              cycleEndMs: now + 4 * 86400 * 1000,
              windowMode: 'fixed',
              kind: 'weekly',
              modelScope: CODEX_MAIN_SCOPE,
            },
            {
              id: 'monthly',
              label: 'Monthly',
              usedPercent: 20,
              resetLabel: new Date(now + 20 * 86400 * 1000).toISOString(),
              resetAtMs: now + 20 * 86400 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 30 * 86400,
              cycleStartMs: now - 10 * 86400 * 1000,
              cycleEndMs: now + 20 * 86400 * 1000,
              windowMode: 'fixed',
              kind: 'monthly',
              modelScope: CODEX_MAIN_SCOPE,
            },
          ],
        }),
      };

      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        return {
          generated_at_ms: Date.now(),
          items: request.windows.map((w) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 10,
            success_calls: 10,
            failure_calls: 0,
            total_tokens: 20_000,
            total_cost: 0.2,
            success_rate: 1,
            last_seen_ms: Date.now() - 1000,
            scope_match_status: 'complete',
            unmatched_requests: 0,
            sync_status: 'ready',
          })),
        };
      });

      await renderAccountsPage();
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const listRequest = mocks.getAccountWindowUsage.mock.calls[0]?.[2] as {
        windows: Array<{ provider_window_id: string; window_key: string; period: string }>;
      };
      expect(listRequest).toBeDefined();

      const monthlyEntries = listRequest.windows.filter(
        (w) => w.provider_window_id === 'monthly' || w.window_key === 'monthly'
      );
      expect(monthlyEntries).toHaveLength(2);

      const queriedPairs = listRequest.windows.map((w) => `${w.provider_window_id}/${w.period}`);
      expect(queriedPairs).toContain('five-hour/current');
      expect(queriedPairs).toContain('weekly/current');
      expect(queriedPairs).toContain('monthly/current');
    });

    it('synchronizes rendered quota windows and list usage targets across Table -> Grid -> Table transitions', async () => {
      mocks.getAccountHistory.mockImplementation(async () =>
        makeAccountHistoryResponse([{
          row_key: getAuthFileSelectionKey(mocks.files[0]),
          account_key: 'antigravity-history',
          matched: true,
          total_requests: 12_400,
          success_calls: 12_300,
          failure_calls: 100,
          total_tokens: 8_700_000,
          total_cost: 18.42,
          success_rate: 0.997,
          first_seen_ms: 1,
          last_seen_ms: 2,
          sync_status: 'ready',
        }])
      );
      const file = {
        name: 'antigravity-pro-matrix.json',
        type: 'antigravity',
        provider: 'antigravity',
        authIndex: 'antigravity-pro-matrix-04',
        account: 'AG Pro Matrix',
        label: 'Antigravity Pro Matrix',
        priority: 0,
        disabled: false,
      } as AuthFileItem;
      mocks.files = [file];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };

      const now = Date.now();
      mocks.quotaState.antigravityQuota = buildCredentialScopedQuotaRecord(file, {
        status: 'success',
        subscription: { plan: 'pro', tierName: 'Pro', tierId: 'g1-pro' },
        groups: [
          {
            id: 'gemini-models',
            label: 'Gemini Models',
            description: 'Models within this group: Gemini Flash, Gemini Pro',
            models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
            buckets: [
              {
                id: 'gemini-5h',
                label: 'Five Hour Limit',
                window: '5h',
                remainingFraction: 0.96,
                resetTime: new Date(now + 3 * 3600 * 1000).toISOString(),
              },
              {
                id: 'gemini-weekly',
                label: 'Weekly Limit',
                window: 'weekly',
                remainingFraction: 0.04,
                resetTime: new Date(now + 4 * 86400 * 1000).toISOString(),
              },
            ],
          },
          {
            id: 'claude-gpt-models',
            label: 'Claude and GPT models',
            description: 'Models within this group: Claude Sonnet, GPT-OSS',
            models: ['claude-sonnet-4-5', 'gpt-oss-120b-medium'],
            buckets: [
              {
                id: '3p-5h',
                label: 'Five Hour Limit',
                window: '5h',
                remainingFraction: 0.11,
                resetTime: new Date(now + 2 * 3600 * 1000).toISOString(),
              },
              {
                id: '3p-weekly',
                label: 'Weekly Limit',
                window: 'weekly',
                remainingFraction: 0.19,
                resetTime: new Date(now + 5 * 86400 * 1000).toISOString(),
              },
            ],
          },
        ],
      });

      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        return {
          generated_at_ms: Date.now(),
          items: request.windows.map((w) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 10,
            success_calls: 10,
            failure_calls: 0,
            total_tokens: 20_000,
            total_cost: 0.2,
            success_rate: 1,
            last_seen_ms: Date.now() - 1000,
            scope_match_status: 'complete',
            unmatched_requests: 0,
            sync_status: 'ready',
          })),
        };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      const selectionKey = getAuthFileSelectionKey(file);

      // 1. Initial Table mode: 4 rendered quota windows & 4 logical usage target windows
      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const initialTableRequest = mocks.getAccountWindowUsage.mock.calls[0]?.[2] as {
        windows: Array<{ provider_window_id?: string; window_key?: string; period: string }>;
      };
      expect(initialTableRequest).toBeDefined();
      const initialTableSelectedWindowIds = new Set(
        initialTableRequest.windows.map((w) => w.provider_window_id || w.window_key)
      );
      expect(initialTableSelectedWindowIds.size).toBe(4);
      expect(Array.from(initialTableSelectedWindowIds)).toEqual(
        expect.arrayContaining([
          'claude-gpt-models:3p-5h',
          'gemini-models:gemini-5h',
          'claude-gpt-models:3p-weekly',
          'gemini-models:gemini-weekly',
        ])
      );

      const initialCard = findAccountCardByKey(renderer, selectionKey);
      const assertHistory = () => {
        expect(findAccountDetailRegion(renderer, selectionKey, 'history').findAllByType('strong')
          .map(readText)).toEqual(['12.4K', '8.7M', '$18.42', '99.7%']);
        expect(mocks.getAccountHistory).toHaveBeenCalledTimes(1);
      };
      assertHistory();
      const initialWindows = initialCard.findAll(
        (node) => typeof node.props['data-account-quota-window'] === 'string'
      );
      expect(initialWindows).toHaveLength(4);
      expect(initialWindows.map((w) => w.props['data-account-quota-window'])).toEqual([
        'claude-gpt-models:3p-5h',
        'gemini-models:gemini-5h',
        'claude-gpt-models:3p-weekly',
        'gemini-models:gemini-weekly',
      ]);
      const initialText = readText(initialCard);
      expect(initialText).toContain('Claude');
      expect(initialText).toContain('Gemini');
      expect(initialText).toContain('5h');
      expect(initialText).toMatch(/Weekly|7d/);

      // 2. Switch to Grid mode: Pro keeps all 4 rendered quota windows & logical usage targets
      const gridButton = renderer.root.find(
        (node) => node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
      );
      await act(async () => {
        gridButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const gridRequest = mocks.getAccountWindowUsage.mock.calls[1]?.[2] as {
        windows: Array<{ provider_window_id?: string; window_key?: string; period: string }>;
      };
      expect(gridRequest).toBeUndefined();

      const gridCard = findAccountCardByKey(renderer, selectionKey);
      assertHistory();
      const gridWindows = gridCard.findAll(
        (node) => typeof node.props['data-account-quota-window'] === 'string'
      );
      expect(gridWindows).toHaveLength(4);
      expect(gridWindows.map((w) => w.props['data-account-quota-window'])).toEqual([
        'claude-gpt-models:3p-5h',
        'claude-gpt-models:3p-weekly',
        'gemini-models:gemini-5h',
        'gemini-models:gemini-weekly',
      ]);
      const gridText = readText(gridCard);
      expect(gridText).toContain('Claude');
      expect(gridText).toContain('Gemini');
      expect(gridText).toContain('5h');
      expect(gridWindows.some((w) => /Weekly|7d/.test(readText(w)))).toBe(true);

      // 3. Switch back to Table mode: keeps 4 rendered quota windows & logical usage targets
      const tableButton = renderer.root.find(
        (node) => node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_table'
      );
      await act(async () => {
        tableButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const restoredTableRequest = mocks.getAccountWindowUsage.mock.calls[2]?.[2] as {
        windows: Array<{ provider_window_id?: string; window_key?: string; period: string }>;
      };
      expect(restoredTableRequest).toBeUndefined();

      const restoredCard = findAccountCardByKey(renderer, selectionKey);
      assertHistory();
      const restoredWindows = restoredCard.findAll(
        (node) => typeof node.props['data-account-quota-window'] === 'string'
      );
      expect(restoredWindows).toHaveLength(4);
      expect(restoredWindows.map((w) => w.props['data-account-quota-window'])).toEqual([
        'claude-gpt-models:3p-5h',
        'gemini-models:gemini-5h',
        'claude-gpt-models:3p-weekly',
        'gemini-models:gemini-weekly',
      ]);
      const restoredText = readText(restoredCard);
      expect(restoredText).toContain('Claude');
      expect(restoredText).toContain('Gemini');
      expect(restoredText).toContain('5h');
      expect(restoredText).toMatch(/Weekly|7d/);
    });

    it('refreshes list window usage on passive 60s evidence refresh interval', async () => {
      vi.useFakeTimers();
      const file = makeCodexFile('codex-passive.json', 'auth-passive', 'passive@example.com');
      mocks.files = [file];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const now = Date.now();
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(file, {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 40,
              resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
              resetAtMs: now + 3 * 3600 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
              modelScope: CODEX_MAIN_SCOPE,
            },
          ],
        }),
      };

      let callCount = 0;
      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        callCount++;
        const cost = callCount === 1 ? 0.5 : 0.8;
        const tokens = callCount === 1 ? 50_000 : 80_000;
        return {
          generated_at_ms: Date.now(),
          items: request.windows.map((w) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 10,
            success_calls: 10,
            failure_calls: 0,
            total_tokens: tokens,
            total_cost: cost,
            success_rate: 1,
            last_seen_ms: Date.now() - 1000,
            scope_match_status: 'complete',
            unmatched_requests: 0,
            sync_status: 'ready',
          })),
        };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
      expect(readText(card)).toContain('$0.50');
      expect(readText(card)).toContain('50.0K');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
      const updatedCard = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
      expect(readText(updatedCard)).toContain('$0.80');
      expect(readText(updatedCard)).toContain('80.0K');
    });

    it('keeps trusted list usage visible while a passive refresh is pending or fails', async () => {
      vi.useFakeTimers();
      const file = makeCodexFile('codex-refresh-retain.json', 'auth-retain', 'retain@example.com');
      const stable = makeCodexFile('codex-stable-sibling.json', 'auth-stable', 'stable@example.com');
      mocks.files = [file, stable];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const now = Date.now();
      const quotaWindows = [{
        id: 'five-hour',
        label: 'Five hours',
        usedPercent: 40,
        resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
        resetAtMs: now + 3 * 3600 * 1000,
        resetAccuracy: 'exact' as const,
        limitWindowSeconds: 5 * 3600,
        modelScope: CODEX_MAIN_SCOPE,
      }];
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(file, {
          status: 'success',
          windows: quotaWindows,
        }),
        ...buildCredentialScopedQuotaRecord(stable, {
          status: 'success',
          windows: quotaWindows,
        }),
      };
      let requests = 0;
      const deferredRefresh: { reject: (() => void) | null } = { reject: null };
      const identityRefresh: { reject: (() => void) | null } = { reject: null };
      mocks.getAccountWindowUsage.mockImplementation((_base, _key, request) => {
        requests += 1;
        if (requests === 2 || requests === 3) {
          return new Promise((_resolve, reject) => {
            const target = requests === 2 ? deferredRefresh : identityRefresh;
            target.reject = () => reject(new Error('temporary network failure'));
          });
        }
        return Promise.resolve({
          generated_at_ms: Date.now(),
          items: request.windows.map((w) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 10,
            success_calls: 10,
            failure_calls: 0,
            total_tokens: 50_000,
            total_cost: 0.5,
            success_rate: 1,
            last_seen_ms: Date.now() - 1000,
            scope_match_status: 'complete',
            unmatched_requests: 0,
            sync_status: 'ready',
          })),
        });
      });

      const renderer = await renderAccountsPage();
      await flushPromises();
      const rowKey = getAuthFileSelectionKey(file);
      expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('$0.50');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
      expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('$0.50');
      expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('50.0K');

      await act(async () => {
        deferredRefresh.reject?.();
        await Promise.resolve();
      });
      await flushPromises();
      expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('$0.50');
      expect(readText(findAccountCardByKey(renderer, rowKey))).toContain('50.0K');

      // The physical filename and auth index stay the same across a credential
      // replacement. A failed request for the new account must not reveal the
      // previous account's retained usage, even if the quota window is identical.
      const replaced = makeCodexFile(file.name, 'auth-retain', 'replacement@example.com');
      expect(getAuthFileSelectionKey(replaced)).toBe(rowKey);
      mocks.files = [replaced, stable];
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(replaced, {
          status: 'success',
          windows: quotaWindows,
        }),
        ...buildCredentialScopedQuotaRecord(stable, {
          status: 'success',
          windows: quotaWindows,
        }),
      };
      await act(async () => {
        renderer.update(<AccountsPage />);
        await Promise.resolve();
      });
      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(3);
      expect(mocks.getAccountWindowUsage.mock.calls[2]?.[2].windows[0]?.account_snapshot).toBe(
        'replacement@example.com'
      );
      expect(readText(findAccountCardByKey(renderer, rowKey))).not.toContain('$0.50');
      expect(readText(findAccountCardByKey(renderer, rowKey))).not.toContain('50.0K');
      expect(readText(findAccountCardByKey(renderer, getAuthFileSelectionKey(stable)))).toContain('$0.50');
      expect(readText(findAccountCardByKey(renderer, getAuthFileSelectionKey(stable)))).toContain('50.0K');

      await act(async () => {
        identityRefresh.reject?.();
        await Promise.resolve();
      });
      await flushPromises();
      expect(readText(findAccountCardByKey(renderer, rowKey))).not.toContain('$0.50');
      expect(readText(findAccountCardByKey(renderer, rowKey))).not.toContain('50.0K');
      expect(readText(findAccountCardByKey(renderer, getAuthFileSelectionKey(stable)))).toContain('$0.50');
      expect(readText(findAccountCardByKey(renderer, getAuthFileSelectionKey(stable)))).toContain('50.0K');
    });

    it('refreshes list window usage after single account quota refresh succeeds without opening drawer', async () => {
      const file = makeCodexFile('codex-manual-row.json', 'auth-manual-row', 'manual-row@example.com');
      mocks.files = [file];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const now = Date.now();
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(file, {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 40,
              resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
              resetAtMs: now + 3 * 3600 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
              modelScope: CODEX_MAIN_SCOPE,
            },
          ],
        }),
      };
      vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());

      let callCount = 0;
      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        callCount++;
        const cost = callCount === 1 ? 0.5 : 0.95;
        const tokens = callCount === 1 ? 50_000 : 95_000;
        return {
          generated_at_ms: Date.now(),
          items: request.windows.map((w) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 10,
            success_calls: 10,
            failure_calls: 0,
            total_tokens: tokens,
            total_cost: cost,
            success_rate: 1,
            last_seen_ms: Date.now() - 1000,
            scope_match_status: 'complete',
            unmatched_requests: 0,
            sync_status: 'ready',
          })),
        };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
      expect(readText(card)).toContain('$0.50');

      const refreshButton = findAccountCardButtonByAriaLabel(
        renderer,
        getAuthFileSelectionKey(file),
        'accounts.refresh_quota'
      );
      await act(async () => {
        await refreshButton.props.onClick();
      });
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
      const updatedCard = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
      expect(readText(updatedCard)).toContain('$0.95');
    });

    it('refreshes list window usage once after batch account quota refresh succeeds', async () => {
      const first = makeCodexFile('codex-batch-1.json', 'auth-batch-1', 'batch-1@example.com');
      const second = makeCodexFile('codex-batch-2.json', 'auth-batch-2', 'batch-2@example.com');
      mocks.files = [first, second];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const now = Date.now();
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(first, {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 40,
              resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
              resetAtMs: now + 3 * 3600 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
              modelScope: CODEX_MAIN_SCOPE,
            },
          ],
        }),
        ...buildCredentialScopedQuotaRecord(second, {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 20,
              resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
              resetAtMs: now + 3 * 3600 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
              modelScope: CODEX_MAIN_SCOPE,
            },
          ],
        }),
      };
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue({
        ...makeCodexQuotaData(),
        windows: [
          makeCodexQuotaWindow({
            id: 'five-hour',
            label: 'Five hours',
            usedPercent: 45,
            resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
            resetAtMs: now + 3 * 3600 * 1000,
            resetAccuracy: 'exact',
            limitWindowSeconds: 5 * 3600,
            modelScope: CODEX_MAIN_SCOPE,
          }),
        ],
      });

      let callCount = 0;
      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        callCount++;
        const cost = callCount === 1 ? 0.5 : 0.95;
        const tokens = callCount === 1 ? 50_000 : 95_000;
        return {
          generated_at_ms: Date.now(),
          items: request.windows.map((w) => ({
            request_key: w.request_key,
            row_key: w.row_key,
            window_key: w.window_key,
            provider_window_id: w.provider_window_id,
            period: w.period,
            from_ms: w.from_ms,
            to_ms: w.to_ms,
            matched: true,
            total_requests: 10,
            success_calls: 10,
            failure_calls: 0,
            total_tokens: tokens,
            total_cost: cost,
            success_rate: 1,
            last_seen_ms: Date.now() - 1000,
            scope_match_status: 'complete',
            unmatched_requests: 0,
            sync_status: 'ready',
          })),
        };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        await batchRefreshButton.props.onClick();
      });
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
    });

    it('retains last verified exact usage when a live list usage request fails silently', async () => {
      vi.useFakeTimers();
      const file = makeCodexFile('codex-fail-clear.json', 'auth-fail-clear', 'fail-clear@example.com');
      mocks.files = [file];
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const now = Date.now();
      mocks.quotaState.codexQuota = {
        ...buildCredentialScopedQuotaRecord(file, {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 40,
              resetLabel: new Date(now + 3 * 3600 * 1000).toISOString(),
              resetAtMs: now + 3 * 3600 * 1000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
              modelScope: CODEX_MAIN_SCOPE,
            },
          ],
        }),
      };

      let callCount = 0;
      mocks.getAccountWindowUsage.mockImplementation(async (_base, _key, request) => {
        callCount++;
        if (callCount === 1) {
          return {
            generated_at_ms: Date.now(),
            items: request.windows.map((w) => ({
              request_key: w.request_key,
              row_key: w.row_key,
              window_key: w.window_key,
              provider_window_id: w.provider_window_id,
              period: w.period,
              from_ms: w.from_ms,
              to_ms: w.to_ms,
              matched: true,
              total_requests: 10,
              success_calls: 10,
              failure_calls: 0,
              total_tokens: 50_000,
              total_cost: 0.5,
              success_rate: 1,
              last_seen_ms: Date.now() - 1000,
              scope_match_status: 'complete',
              unmatched_requests: 0,
              sync_status: 'ready',
            })),
          };
        }
        throw new Error('Manager server connection dropped');
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(1);
      const card = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
      expect(readText(card)).toContain('$0.50');

      mocks.showNotification.mockClear();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await flushPromises();

      expect(mocks.getAccountWindowUsage).toHaveBeenCalledTimes(2);
      const cardAfterFailure = findAccountCardByKey(renderer, getAuthFileSelectionKey(file));
      expect(readText(cardAfterFailure)).toContain('$0.50');
      expect(readText(cardAfterFailure)).toContain('50.0K');
      expect(mocks.showNotification).not.toHaveBeenCalled();
    });

    it('provides keyboard accessibility for Grid card shortcuts and includes footer detail button', async () => {
      const file = makeCodexFile('codex-a11y.json', 'auth-a11y', 'a11y@example.com');
      mocks.files = [file];
      const targetSelectionKey = getAuthFileSelectionKey(file);

      const renderer = await renderAccountsPage();
      await flushPromises();

      const gridButton = renderer.root.find(
        (node) => node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
      );
      await act(async () => {
        gridButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      const card = renderer.root.findByProps({ 'data-account-card': targetSelectionKey });
      expect(card.type).toBe('article');
      expect(card.props.role).toBeUndefined();
      expect(card.props.tabIndex).toBeUndefined();

      const detailButton = card.findAll(
        (node) =>
          node.type === 'button' &&
          typeof node.props?.className === 'string' &&
          node.props.className.includes('rowDetailButton')
      )[0];
      expect(detailButton).toBeTruthy();
      expect(detailButton.props['aria-label']).toContain('accounts.open_detail');

      const recentStatusSection = card.findByProps({
        'data-account-grid-recent-status': targetSelectionKey,
      });
      expect(recentStatusSection.props.role).toBe('button');
      expect(recentStatusSection.props.tabIndex).toBe(0);

      const stopPropagation = vi.fn();
      const preventDefault = vi.fn();

      await act(async () => {
        recentStatusSection.props.onKeyDown({
          key: 'Enter',
          stopPropagation,
          preventDefault,
        });
        await Promise.resolve();
      });
      await flushPromises();

      expect(stopPropagation).toHaveBeenCalled();
      expect(preventDefault).toHaveBeenCalled();
      expect(renderer.root.findByType(AccountOverviewTab)).toBeTruthy();

      const quotaSection = card.findAll(
        (node) =>
          typeof node.props?.className === 'string' &&
          node.props.className.includes('accountGridCardQuota')
      )[0];
      expect(quotaSection.props.role).toBe('button');
      expect(quotaSection.props.tabIndex).toBe(0);

      await act(async () => {
        quotaSection.props.onKeyDown({
          key: ' ',
          stopPropagation,
          preventDefault,
        });
        await Promise.resolve();
      });
      await flushPromises();

      expect(renderer.root.findByType(AccountQuotaTab)).toBeTruthy();
    });
  });

  describe('responsive quota presentation and split codex refresh flows', () => {
    it('calls full detail refresh on single row refresh for Codex', async () => {
      const file = makeCodexFile('codex-row-summary.json', 'auth-detail-1', 'detail@example.com');
      mocks.files = [file];
      const detailSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
      const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota');

      const renderer = await renderAccountsPage();
      await flushPromises();

      await act(async () => {
        findAccountCardButtonByAriaLabel(
          renderer,
          getAuthFileSelectionKey(file),
          'accounts.refresh_quota'
        ).props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(detailSpy).toHaveBeenCalledTimes(1);
      expect(summarySpy).not.toHaveBeenCalled();
    });

    it('calls full refresh on credential detail quota refresh for Codex (1 usage, 1 reset credits)', async () => {
      const file = makeCodexFile('codex-detail-full.json', 'auth-detail-1', 'detail@example.com');
      mocks.files = [file];
      const detailSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
      const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota');

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, 'codex-detail-full.json');
      await flushPromises();

      await act(async () => {
        const detailRefreshButton = renderer.root
          .findByType(Drawer)
          .findAllByType(Button)
          .find((node) => readText(node.props.children).includes('accounts.refresh_quota'));
        if (!detailRefreshButton) throw new Error('Detail quota refresh button not found');
        detailRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(detailSpy).toHaveBeenCalledTimes(1);
      expect(summarySpy).not.toHaveBeenCalled();
    });

    it('calls summary only for each credential during batch quota refresh', async () => {
      const fileA = makeCodexFile('codex-batch-1.json', 'auth-b-1', 'b1@example.com');
      const fileB = makeCodexFile('codex-batch-2.json', 'auth-b-2', 'b2@example.com');
      mocks.files = [fileA, fileB];
      mocks.selectedFiles = new Set([getAuthFileSelectionKey(fileA), getAuthFileSelectionKey(fileB)]);

      const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
      const detailSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota');

      const renderer = await renderAccountsPage();
      await flushPromises();

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(summarySpy).toHaveBeenCalledTimes(2);
      expect(detailSpy).not.toHaveBeenCalled();
    });

    it('schedules Meta credentials during batch quota refresh', async () => {
      const fileCodex = makeCodexFile('codex-batch-1.json', 'auth-b-1', 'b1@example.com');
      const fileMeta: AuthFileItem = {
        name: 'meta-batch.json',
        type: 'meta',
        provider: 'meta',
        auth_index: 'auth-m-1',
        authIndex: 'auth-m-1',
        account: 'meta-batch@example.com',
        auth_kind: 'oauth',
        runtimeOnly: false,
      };
      mocks.files = [fileCodex, fileMeta];
      mocks.selectedFiles = new Set([getAuthFileSelectionKey(fileCodex), getAuthFileSelectionKey(fileMeta)]);

      const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData());
      const metaSpy = vi.spyOn(META_CONFIG, 'fetchQuota').mockResolvedValue(makeMetaQuotaData());
      const showNotificationSpy = mocks.showNotification;

      const renderer = await renderAccountsPage();
      await flushPromises();

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(summarySpy).toHaveBeenCalledTimes(1);
      expect(metaSpy).toHaveBeenCalledTimes(1);
      expect(showNotificationSpy).toHaveBeenCalledWith(
        'accounts.quota_refresh_result:2:2',
        'success'
      );
      expect(showNotificationSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('common.unknown_error'),
        expect.anything()
      );
    });

    it('renders quota refresh button for Meta credentials in row actions and detail drawer', async () => {
      const fileMeta: AuthFileItem = {
        name: 'meta-card.json',
        type: 'meta',
        provider: 'meta',
        auth_index: 'auth-m-card',
        authIndex: 'auth-m-card',
        account: 'meta-card@example.com',
        auth_kind: 'oauth',
        runtimeOnly: false,
      };
      mocks.files = [fileMeta];
      const metaSpy = vi.spyOn(META_CONFIG, 'fetchQuota').mockResolvedValue(makeMetaQuotaData());

      const renderer = await renderAccountsPage();
      await flushPromises();

      const rowButtons = renderer.root.findAllByType(Button);
      const rowRefreshButton = rowButtons.find(
        (b) => typeof b.props.className === 'string' && b.props.className.includes('accountIconButtonRefresh')
      );
      expect(rowRefreshButton).toBeDefined();

      await act(async () => {
        rowRefreshButton!.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();
      expect(metaSpy).toHaveBeenCalledTimes(1);

      const detailButton = rowButtons.find(
        (b) => b.props.title === 'accounts.open_detail' || b.props['aria-label'] === 'accounts.open_detail'
      );
      if (detailButton) {
        await act(async () => {
          detailButton.props.onClick();
          await Promise.resolve();
        });
        await flushPromises();

        const drawer = renderer.root.findByType(Drawer);
        const drawerRefresh = drawer
          .findAllByType(Button)
          .find((b) => readText(b.props.children).includes('accounts.refresh_quota'));
        expect(drawerRefresh).toBeDefined();
      }
    });

    it('does not render quota refresh button for runtimeOnly Meta credentials', async () => {
      const fileMeta: AuthFileItem = {
        name: 'meta-runtime.json',
        type: 'meta',
        provider: 'meta',
        auth_kind: 'oauth',
        runtimeOnly: true,
      };
      mocks.files = [fileMeta];

      const renderer = await renderAccountsPage();
      await flushPromises();

      const rowButtons = renderer.root.findAllByType(Button);
      const rowRefreshButton = rowButtons.find(
        (b) => typeof b.props.className === 'string' && b.props.className.includes('accountIconButtonRefresh')
      );
      expect(rowRefreshButton).toBeUndefined();
    });

    it('triggers account detail parity check once when open credential succeeds in batch refresh', async () => {
      const fileA = makeCodexFile('codex-open.json', 'auth-open-1', 'open@example.com');
      const fileB = makeCodexFile('codex-other.json', 'auth-other-1', 'other@example.com');
      mocks.files = [fileA, fileB];
      mocks.selectedFiles = new Set([getAuthFileSelectionKey(fileA), getAuthFileSelectionKey(fileB)]);
      mocks.panelFeatureAvailability = {
        checking: false,
        managerServiceBase: 'http://manager.local:18317',
        requestMonitoringAvailable: true,
        serverCodexInspectionAvailable: false,
      };
      const storeKeyA = CODEX_CONFIG.getStoreKey?.(fileA) ?? fileA.name;
      mocks.quotaState.codexQuota = {
        [storeKeyA]: {
          status: 'success',
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 10,
              resetAtMs: Date.now() + 3600_000,
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 3600,
            },
          ],
          ...buildQuotaCredentialIdentity(fileA),
          fetchedAtMs: 1,
        },
      };

      installCodexQuotaStoreMutationMock();
      const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue({
        ...makeCodexQuotaData(),
        windows: [
          makeCodexQuotaWindow({
            label: 'Primary limit',
            usedPercent: 20,
            resetAtMs: Date.now() + 3600_000,
            limitWindowSeconds: 5 * 3600,
          }),
        ],
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, 'codex-open.json');
      await flushPromises();

      const callsBefore = mocks.getAccountWindowUsage.mock.calls.length;

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      for (let i = 0; i < 5; i++) {
        await flushPromises();
      }

      expect(summarySpy).toHaveBeenCalled();
      expect(mocks.getAccountWindowUsage.mock.calls.length).toBeGreaterThan(callsBefore);
    });

    it('verifies reset credits only and then requests full quota after consuming credit', async () => {
      const file = makeCodexFile('codex-consume.json', 'auth-c-1', 'consume@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      installCodexQuotaStoreMutationMock();
      const fullSpy = vi
        .spyOn(CODEX_CONFIG, 'fetchQuota')
        .mockResolvedValueOnce(makeCodexQuotaData(0));

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, 'codex-consume.json');
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(fullSpy).not.toHaveBeenCalled();
      const resetCalls = mocks.apiRequest.mock.calls.filter(
        ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
      );
      expect(resetCalls.length).toBeGreaterThanOrEqual(1);
      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };

      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(fullSpy).toHaveBeenCalledTimes(1);
    });

    it('treats empty credits payload without available_count as valid 0 count during reset live verification', async () => {
      const file = makeCodexFile('codex-empty-credits.json', 'auth-ec-1', 'empty@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
        },
      };

      installCodexQuotaStoreMutationMock();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { credits: [] },
            bodyText: JSON.stringify({ credits: [] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(0);
      expect(committed[storeKey]?.rateLimitResetCredits).toEqual([]);
      expect(committed[storeKey]?.resetCreditsDetailStale).toBe(false);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_no_credits:empty@example.com',
        'info'
      );
      expect(
        mocks.showNotification.mock.calls.some(
          ([message, type]) =>
            type === 'error' &&
            typeof message === 'string' &&
            (message.includes('reset_verify_failed') || message.includes('reset_credits_invalid_payload'))
        )
      ).toBe(false);
    });

    it('resolves count from credits array length when available_count is omitted during reset live verification', async () => {
      const file = makeCodexFile('codex-inferred-count.json', 'auth-ic-1', 'inferred@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-0')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
        },
      };

      installCodexQuotaStoreMutationMock();
      const rawCreditA = {
        id: 'cred-a',
        reset_type: 'codex_rate_limits',
        status: 'available',
        granted_at: new Date(Date.now() - 60_000).toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { credits: [rawCreditA] },
            bodyText: JSON.stringify({ credits: [rawCreditA] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      const confirmationArgs = mocks.showConfirmation.mock.calls[0]?.[0] as {
        message: string;
        confirmText: string;
      };
      expect(confirmationArgs.message).toBe('codex_quota.reset_confirm_message:inferred@example.com:1');
      expect(confirmationArgs.confirmText).toBe('codex_quota.reset_button:1');
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(1);
      expect(committed[storeKey]?.rateLimitResetCredits).toHaveLength(1);
      expect(committed[storeKey]?.rateLimitResetCredits?.[0].id).toBe('cred-a');
      expect(committed[storeKey]?.resetCreditsDetailStale).toBe(false);
    });

    it('prioritizes explicit available_count when provider returns both count and credits during live verification', async () => {
      const file = makeCodexFile('codex-explicit-count.json', 'auth-exc-1', 'explicit@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-0')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
        },
      };

      installCodexQuotaStoreMutationMock();
      const rawCreditA = {
        id: 'cred-a',
        reset_type: 'codex_rate_limits',
        status: 'available',
        granted_at: new Date(Date.now() - 60_000).toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 5, credits: [rawCreditA] },
            bodyText: JSON.stringify({ available_count: 5, credits: [rawCreditA] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_verify_incomplete_details'),
        'error'
      );
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(5);
      expect(committed[storeKey]?.rateLimitResetCredits).toHaveLength(1);
    });

    it('authoritatively clears conflicting detail records to empty when live verification returns available_count=0 with credits', async () => {
      const file = makeCodexFile('codex-zero-with-credits.json', 'auth-zwc-1', 'zero-credits@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const initialDetailEvidence = Date.now() - 60_000;
      const oldCredit = makeResetCredit('old-cred-1');
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [oldCredit],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsCountEvidenceAtMs: initialDetailEvidence,
          resetCreditsDetailEvidenceAtMs: initialDetailEvidence,
        },
      };

      installCodexQuotaStoreMutationMock();
      const rawCreditA = {
        id: 'cred-a',
        reset_type: 'codex_rate_limits',
        status: 'available',
        granted_at: new Date(Date.now() - 60_000).toISOString(),
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      };
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 0, credits: [rawCreditA] },
            bodyText: JSON.stringify({ available_count: 0, credits: [rawCreditA] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(0);
      expect(committed[storeKey]?.rateLimitResetCredits).toEqual([]);
      expect(committed[storeKey]?.resetCreditsCountEvidenceAtMs).toBeGreaterThan(initialDetailEvidence);
      expect(committed[storeKey]?.resetCreditsDetailEvidenceAtMs).toBeGreaterThan(initialDetailEvidence);
      expect(committed[storeKey]?.resetCreditsCountEvidenceAtMs).toBe(committed[storeKey]?.resetCreditsDetailEvidenceAtMs);
      expect(committed[storeKey]?.resetCreditsDetailStale).toBe(false);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_no_credits:zero-credits@example.com',
        'info'
      );
      expect(
        mocks.showNotification.mock.calls.some(
          ([message, type]) =>
            type === 'error' &&
            typeof message === 'string' &&
            (message.includes('reset_verify_failed') || message.includes('reset_credits_invalid_payload'))
        )
      ).toBe(false);
    });

    it('Test 11: live verification fails closed on count-only payload while preserving existing trusted display details', async () => {
      const file = makeCodexFile('codex-live-count-only.json', 'auth-lco-1', 'livecount@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const initialDetailEvidence = 10_000;
      const creditA = makeResetCredit('trusted-cred-1');
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [creditA],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsCountEvidenceAtMs: initialDetailEvidence,
          resetCreditsDetailEvidenceAtMs: initialDetailEvidence,
          resetCreditsDetailStale: false,
        },
      };

      installCodexQuotaStoreMutationMock();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1 },
            bodyText: JSON.stringify({ available_count: 1 }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_verify_count_only:livecount@example.com',
        'error'
      );
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(1);
      expect(committed[storeKey]?.rateLimitResetCredits).toEqual([creditA]);
      expect(committed[storeKey]?.resetCreditsDetailEvidenceAtMs).toBe(initialDetailEvidence);
      expect(committed[storeKey]?.resetCreditsDetailStale).toBe(false);
    });

    it('Test 12: live verification fails closed when credits field is malformed and no valid count exists', async () => {
      const file = makeCodexFile('codex-live-malformed.json', 'auth-lm-1', 'malformed@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const initialDetailEvidence = 10_000;
      const creditA = makeResetCredit('trusted-cred-2');
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [creditA],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsCountEvidenceAtMs: initialDetailEvidence,
          resetCreditsDetailEvidenceAtMs: initialDetailEvidence,
          resetCreditsDetailStale: false,
        },
      };

      installCodexQuotaStoreMutationMock();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { credits: 'invalid' },
            bodyText: JSON.stringify({ credits: 'invalid' }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(
        mocks.showNotification.mock.calls.some(
          ([message, type]) => type === 'error' && typeof message === 'string' && message.includes('reset_verify_failed')
        )
      ).toBe(true);
      const preservedState = (mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[storeKey];
      expect(preservedState?.rateLimitResetCreditsAvailableCount).toBe(1);
      expect(preservedState?.rateLimitResetCredits).toEqual([creditA]);
    });

    it('does not loop auto-fetch when detail endpoint returns count-only response and allows manual anchor retry', async () => {
      mocks.location = { pathname: '/accounts', search: '?layout=grid' };
      const file = makeCodexFile('codex-autofetch-countonly.json', 'auth-af-1', 'autofetch@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 2,
          rateLimitResetCredits: [],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
          resetCreditsCountEvidenceAtMs: 1_000,
          resetCreditsDetailEvidenceAtMs: null,
          resetCreditsDetailStale: false,
        },
      };

      installCodexQuotaStoreMutationMock();
      let callCount = 0;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          callCount++;
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 2 },
            bodyText: JSON.stringify({ available_count: 2 }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await flushPromises();

      await act(async () => {
        await Promise.resolve();
      });
      await flushPromises();
      await act(async () => {
        await Promise.resolve();
      });
      await flushPromises();

      expect(callCount).toBe(1);
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(2);
      expect(committed[storeKey]?.resetCreditsDetailEvidenceAtMs).toBeNull();
      expect(committed[storeKey]?.rateLimitResetCredits).toEqual([]);

      const anchorButtons = renderer.root
        .findAll((node) => node.props['data-detail-anchor'] === 'reset-records');
      expect(anchorButtons).toHaveLength(1);

      await act(async () => {
        anchorButtons[0].props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });
      await flushPromises();

      expect(callCount).toBe(2);
    });

    it('requests reset credits only on reset records anchor click with single-flight control', async () => {
      mocks.location = { pathname: '/accounts', search: '?layout=grid' };
      const file = makeCodexFile('codex-anchor.json', 'auth-anc-1', 'anchor@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-anc-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      installCodexQuotaStoreMutationMock();
      const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota');
      const detailSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota');
      const deferred = createDeferred<ApiCallResult>();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return deferred.promise;
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      const anchorButtons = renderer.root
        .findAll((node) => node.props['data-detail-anchor'] === 'reset-records');
      expect(anchorButtons).toHaveLength(1);

      await act(async () => {
        anchorButtons[0].props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        anchorButtons[0].props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });

      const resetCalls = mocks.apiRequest.mock.calls.filter(
        ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
      );
      expect(resetCalls).toHaveLength(1);
      expect(detailSpy).not.toHaveBeenCalled();
      expect(summarySpy).not.toHaveBeenCalled();
      deferred.resolve({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: { available_count: 1, credits: [] },
        bodyText: '{"available_count":1,"credits":[]}',
      });
      await flushPromises();
    });

    it('does not reuse a superseded reset request and fails closed after a stale response', async () => {
      mocks.location = { pathname: '/accounts', search: '?layout=grid' };
      const nowMs = Date.now();
      const file = makeCodexFile('codex-stale-reset.json', 'auth-stale-reset', 'stale-reset@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [
            makeCodexQuotaWindow({
              id: 'five-hour',
              label: '5h',
              usedPercent: 20,
              resetAtMs: nowMs + 3600_000,
            }),
          ],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('stale-reset-credit')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      const resetA = createDeferred<ApiCallResult>();
      const resetC = createDeferred<ApiCallResult>();
      let resetRequestCount = 0;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          resetRequestCount += 1;
          return resetRequestCount === 1 ? resetA.promise : resetC.promise;
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      const summaryRefresh = createDeferred<CodexQuotaData>();
      const summarySpy = vi
        .spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
        .mockImplementationOnce(() => summaryRefresh.promise);

      const renderer = await renderAccountsPage();
      await flushPromises();

      // 1. 通过 reset-records anchor 启动 reset-detail request A
      const resetRecordsAnchor = renderer.root.findByProps({
        'data-account-reset-credits': getAuthFileSelectionKey(file),
      });
      await act(async () => {
        resetRecordsAnchor.props.onClick({
          stopPropagation: () => {},
          preventDefault: () => {},
        });
        await Promise.resolve();
      });
      await flushPromises();
      expect(resetRequestCount).toBe(1);

      // 2. A 保持 pending
      // 3. 对同 credential 启动另一个 quota request 从而 supersede A
      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();
      expect(summarySpy).toHaveBeenCalledTimes(1);

      // 4. A 此时仍然存在于 single-flight Map，但已被 supersede
      // 5. 在 A 尚未完成时启动 reset verification
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      // 6. verification 不得 reuse A
      // 7. 必须启动新的 reset-detail request C
      expect(resetRequestCount).toBe(2);

      // 在 C 仍 pending 时让 A 完成 (验证旧 entry 的 finally 不会删除新的 C entry)
      resetA.resolve({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: {
          available_count: 99,
          credits: [makeLiveRawResetCredit('stale-response-credit')],
        },
        bodyText: '{"available_count":99,"credits":[]}',
      });
      await flushPromises();

      // A 不得打开 confirmation 或写入 store
      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(applyCodexQuotaCommits()[storeKey]?.rateLimitResetCreditsAvailableCount).not.toBe(99);

      // 8. C 返回 fresh reset-credit evidence
      resetC.resolve({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: {
          available_count: 2,
          credits: [
            makeLiveRawResetCredit('fresh-credit-1'),
            makeLiveRawResetCredit('fresh-credit-2'),
          ],
        },
        bodyText: '{"available_count":2,"credits":[]}',
      });
      await flushPromises();

      // 9. verification 只能使用 C，打开 confirmation
      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      expect(applyCodexQuotaCommits()[storeKey].rateLimitResetCreditsAvailableCount).toBe(2);

      summaryRefresh.resolve(makeCodexQuotaData(0));
      await flushPromises();
    });

    it('silently discards a stale reset rejection after a full quota refresh supersedes it', async () => {
      const file = makeCodexFile('codex-stale-error.json', 'auth-stale-error', 'stale-error@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('stale-error-credit')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      const resetA = createDeferred<ApiCallResult>();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) return resetA.promise;
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData(0));

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        await Promise.resolve();
      });
      await flushPromises();
      expect(resetA.promise).toBeInstanceOf(Promise);

      await act(async () => {
        findButtonByText(renderer, 'accounts.refresh_quota').props.onClick();
        await Promise.resolve();
      });
      await flushPromises();
      resetA.reject(new Error('old request failed'));
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(
        mocks.showNotification.mock.calls.some(
          ([message]) => typeof message === 'string' && message.includes('reset_verify_failed')
        )
      ).toBe(false);
      expect(applyCodexQuotaCommits()[storeKey].rateLimitResetCreditsError).not.toBe(
        'old request failed'
      );
    });

    it('keeps a current reset request reusable after an old connection request completes', async () => {
      mocks.location = { pathname: '/accounts', search: '?layout=grid' };
      const file = makeCodexFile('codex-reset-connection.json', 'auth-reset-connection', 'reset-connection@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('connection-credit')],
          ...buildQuotaCredentialIdentity(file),
        },
      };
      installCodexQuotaStoreMutationMock();

      const resetA = createDeferred<ApiCallResult>();
      const resetB = createDeferred<ApiCallResult>();
      let resetRequestCount = 0;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          resetRequestCount += 1;
          return resetRequestCount === 1 ? resetA.promise : resetB.promise;
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();
      const firstAnchor = renderer.root.findByProps({
        'data-account-reset-credits': getAuthFileSelectionKey(file),
      });
      await act(async () => {
        firstAnchor.props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });
      await flushPromises();
      expect(resetRequestCount).toBe(1);

      mocks.apiBase = 'http://cpa-b.local:8317';
      await act(async () => {
        renderer.update(<AccountsPage />);
        await Promise.resolve();
      });
      await flushPromises();

      const secondAnchor = renderer.root.findByProps({
        'data-account-reset-credits': getAuthFileSelectionKey(file),
      });
      await act(async () => {
        secondAnchor.props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });
      await flushPromises();
      expect(resetRequestCount).toBe(2);

      resetA.resolve({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: { available_count: 1, credits: [] },
        bodyText: '{"available_count":1,"credits":[]}',
      });
      await flushPromises();

      const thirdAnchor = renderer.root.findByProps({
        'data-account-reset-credits': getAuthFileSelectionKey(file),
      });
      await act(async () => {
        thirdAnchor.props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });
      await flushPromises();
      expect(resetRequestCount).toBe(2);

      resetB.resolve({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: { available_count: 0, credits: [] },
        bodyText: '{"available_count":0,"credits":[]}',
      });
      await flushPromises();
      expect(applyCodexQuotaCommits()[storeKey].rateLimitResetCreditsAvailableCount).toBe(0);
    });

    it('blocks subsequent credentials on Claude 429 rateLimited while allowing other providers to continue', async () => {
      const claude1 = {
        name: 'claude-1.json',
        type: 'claude',
        provider: 'claude',
        authIndex: 'claude-auth-1',
        account: 'c1@example.com',
      } as AuthFileItem;
      const claude2 = {
        name: 'claude-2.json',
        type: 'claude',
        provider: 'claude',
        authIndex: 'claude-auth-2',
        account: 'c2@example.com',
      } as AuthFileItem;
      const codex1 = makeCodexFile('codex-1.json', 'auth-cdx-1', 'cdx1@example.com');
      mocks.files = [claude1, claude2, codex1];
      mocks.selectedFiles = new Set([
        getAuthFileSelectionKey(claude1),
        getAuthFileSelectionKey(claude2),
        getAuthFileSelectionKey(codex1),
      ]);

      const claudeSpy = vi.spyOn(CLAUDE_CONFIG, 'fetchQuota')
        .mockResolvedValueOnce({
          windows: [],
          planType: null,
          quotaInventoryObserved: true,
          rateLimited: true,
        });
      const codexSpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
        .mockResolvedValueOnce(makeCodexQuotaData());

      const renderer = await renderAccountsPage();
      await flushPromises();

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      // Claude #1 executed, Claude #2 skipped, Codex #1 executed
      expect(claudeSpy).toHaveBeenCalledTimes(1);
      expect(codexSpy).toHaveBeenCalledTimes(1);
      // Batch summary toast: plannedCount is 3, success is 2 (Claude 1 + Codex 1)
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_result:2:3',
        'warning'
      );
      // Rate limit skipped toast: 1 skipped
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_rate_limited_skipped:1',
        'warning'
      );
    });

    it('blocks subsequent credentials on xAI 429 rateLimited while allowing other providers to continue', async () => {
      const xai1 = {
        name: 'xai-1.json',
        type: 'xai',
        provider: 'xai',
        authIndex: 'xai-auth-1',
        account: 'x1@example.com',
      } as AuthFileItem;
      const xai2 = {
        name: 'xai-2.json',
        type: 'xai',
        provider: 'xai',
        authIndex: 'xai-auth-2',
        account: 'x2@example.com',
      } as AuthFileItem;
      const xai3 = {
        name: 'xai-3.json',
        type: 'xai',
        provider: 'xai',
        authIndex: 'xai-auth-3',
        account: 'x3@example.com',
      } as AuthFileItem;
      const codex1 = makeCodexFile('codex-x.json', 'auth-cdx-x', 'cdxx@example.com');
      mocks.files = [xai1, xai2, xai3, codex1];
      mocks.selectedFiles = new Set([
        getAuthFileSelectionKey(xai1),
        getAuthFileSelectionKey(xai2),
        getAuthFileSelectionKey(xai3),
        getAuthFileSelectionKey(codex1),
      ]);

      const xaiSpy = vi.spyOn(XAI_CONFIG, 'fetchQuota')
        .mockResolvedValueOnce({
          periodType: 'monthly',
          usagePercent: 10,
          productUsage: [],
          monthlyLimitCents: 10000,
          usedCents: 1000,
          includedUsedCents: 1000,
          onDemandCapCents: 0,
          onDemandUsedCents: 0,
          onDemandUsedPercent: 0,
          usedPercent: 10,
          rateLimited: true,
        });
      const codexSpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
        .mockResolvedValueOnce(makeCodexQuotaData());

      const renderer = await renderAccountsPage();
      await flushPromises();

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      // xAI #1 executed, xAI #2 and #3 skipped, Codex #1 executed
      expect(xaiSpy).toHaveBeenCalledTimes(1);
      expect(codexSpy).toHaveBeenCalledTimes(1);
      // Batch summary toast: plannedCount is 4, success is 2 (xAI 1 + Codex 1)
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_result:2:4',
        'warning'
      );
      // Rate limit skipped toast: 2 skipped
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_rate_limited_skipped:2',
        'warning'
      );
    });

    it('blocks subsequent credentials on Antigravity 429 rateLimited', async () => {
      const ag1 = {
        name: 'ag-1.json',
        type: 'antigravity',
        provider: 'antigravity',
        authIndex: 'ag-auth-1',
        account: 'ag1@example.com',
      } as AuthFileItem;
      const ag2 = {
        name: 'ag-2.json',
        type: 'antigravity',
        provider: 'antigravity',
        authIndex: 'ag-auth-2',
        account: 'ag2@example.com',
      } as AuthFileItem;
      mocks.files = [ag1, ag2];
      mocks.selectedFiles = new Set([
        getAuthFileSelectionKey(ag1),
        getAuthFileSelectionKey(ag2),
      ]);

      const agSpy = vi.spyOn(ANTIGRAVITY_CONFIG, 'fetchQuota')
        .mockResolvedValueOnce({
          groups: [],
          quotaInventoryObserved: true,
          serverTimeOffsetMs: 0,
          rateLimited: true,
        });

      const renderer = await renderAccountsPage();
      await flushPromises();

      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(agSpy).toHaveBeenCalledTimes(1);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_result:1:2',
        'warning'
      );
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_rate_limited_skipped:1',
        'warning'
      );
    });

    it('uses warning feedback when a batch has only successful rate-limited refreshes', async () => {
      const file = {
        name: 'xai-batch-partial.json',
        type: 'xai',
        provider: 'xai',
        authIndex: 'xai-batch-partial-1',
        account: 'xai-batch-partial@example.com',
      } as AuthFileItem;
      mocks.files = [file];
      vi.spyOn(XAI_CONFIG, 'fetchQuota').mockResolvedValue({
        periodType: 'weekly',
        usagePercent: 10,
        productUsage: [],
        monthlyLimitCents: 10_000,
        usedCents: 1_000,
        includedUsedCents: 1_000,
        onDemandCapCents: 0,
        onDemandUsedCents: 0,
        onDemandUsedPercent: 0,
        usedPercent: 10,
        rateLimited: true,
      });

      const renderer = await renderAccountsPage();
      const batchRefreshButton = findButtonByText(renderer, 'accounts.refresh_quota');
      await act(async () => {
        batchRefreshButton.props.onClick();
        await Promise.resolve();
      });
      await flushPromises();

      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_result:1:1',
        'warning'
      );
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'accounts.quota_refresh_partial_rate_limited',
        'warning'
      );
      expect(mocks.showNotification).not.toHaveBeenCalledWith(
        'accounts.quota_refresh_result:1:1',
        'success'
      );
    });

    it('creates minimal state without fetchedAtMs or quotaInventoryObserved on success, and no error state on failure', async () => {
      mocks.location = { pathname: '/accounts', search: '?layout=grid' };
      const file = makeCodexFile('codex-noactive.json', 'auth-noactive-1', 'noactive@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-init-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      installCodexQuotaStoreMutationMock();

      // Case A: success creates minimal state without fetchedAtMs or quotaInventoryObserved
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: {
              available_count: 2,
              credits: [
                {
                  id: 'cred-noactive-1',
                  reset_type: 'codex_rate_limits',
                  status: 'available',
                  expires_at: '2026-12-31T00:00:00Z',
                },
              ],
            },
            bodyText: '{"available_count":2,"credits":[]}',
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await flushPromises();

      const anchorButtons = renderer.root
        .findAll((node) => node.props['data-detail-anchor'] === 'reset-records');
      expect(anchorButtons).toHaveLength(1);

      // Clear quota store before clicking anchor to simulate missing active quota state
      mocks.quotaState.codexQuota = {};

      await act(async () => {
        anchorButtons[0].props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });
      await flushPromises();

      const successState = (mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[storeKey];
      expect(successState).toBeDefined();
      expect(successState.rateLimitResetCreditsAvailableCount).toBe(2);
      expect((successState as unknown as Record<string, unknown>).fetchedAtMs).toBeUndefined();
      expect((successState as unknown as Record<string, unknown>).quotaInventoryObserved).toBeUndefined();

      // Case B: failure does not create an error state when no active state exists
      const fileFail = makeCodexFile('codex-fail.json', 'auth-fail-1', 'fail@example.com');
      mocks.files = [fileFail];
      const failStoreKey = CODEX_CONFIG.getStoreKey?.(fileFail) ?? fileFail.name;
      mocks.quotaState.codexQuota = {
        [failStoreKey]: {
          status: 'success',
          windows: [],
          quotaInventoryObserved: true,
          rateLimitResetCreditsAvailableCount: 1,
          rateLimitResetCredits: [makeResetCredit('cred-init-2')],
          ...buildQuotaCredentialIdentity(fileFail),
          fetchedAtMs: 1,
        },
      };

      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          throw new Error('upstream unavailable');
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      const rendererFail = await renderAccountsPage();
      await flushPromises();

      const failAnchorButtons = rendererFail.root
        .findAll((node) => node.props['data-detail-anchor'] === 'reset-records');
      expect(failAnchorButtons).toHaveLength(1);

      // Clear quota store before clicking anchor
      mocks.quotaState.codexQuota = {};

      await act(async () => {
        failAnchorButtons[0].props.onClick({ stopPropagation: () => {}, preventDefault: () => {} });
        await Promise.resolve();
      });
      await flushPromises();

      expect((mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[failStoreKey]).toBeUndefined();
    });

    it('shares single-flight in-flight verification between anchor and consume confirmation', async () => {
      const file = makeCodexFile('codex-shared.json', 'auth-sh-1', 'sh@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      installCodexQuotaStoreMutationMock();
      const fullSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData(0));
      const deferred = createDeferred<ApiCallResult>();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return deferred.promise;
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, 'codex-shared.json');
      await flushPromises();

      const resetAction = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
      await act(async () => {
        resetAction.props.onClick();
        await Promise.resolve();
      });

      const resetCalls = mocks.apiRequest.mock.calls.filter(
        ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
      );
      expect(resetCalls).toHaveLength(1);

      const sharedCredit = makeLiveRawResetCredit('shared-cred-1');
      deferred.resolve({
        statusCode: 200,
        hasStatusCode: true,
        header: {},
        body: { available_count: 1, credits: [sharedCredit] },
        bodyText: JSON.stringify({ available_count: 1, credits: [sharedCredit] }),
      });
      await flushPromises();

      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(fullSpy).toHaveBeenCalledTimes(1);
    });

    it('increments getAccountWindowUsage after 60s fake timer without requesting provider quota or reset details', async () => {
      vi.useFakeTimers();
      try {
        const file = makeCodexFile('codex-passive.json', 'auth-p-1', 'passive@example.com');
        mocks.files = [file];
        mocks.location = {
          pathname: '/accounts',
          search: `?account=${encodeURIComponent(`${file.name}\u0000auth-p-1`)}&tab=quota`,
        };
        mocks.panelFeatureAvailability = {
          checking: false,
          managerServiceBase: 'http://manager.local:18317',
          requestMonitoringAvailable: true,
          serverCodexInspectionAvailable: false,
        };

        const resetAtMs = Date.now() + 5 * 60 * 60 * 1000;
        mocks.quotaState.codexQuota = buildCredentialScopedQuotaRecord(file, {
          status: 'success',
          quotaInventoryObserved: true,
          fetchedAtMs: Date.now(),
          windows: [
            {
              id: 'five-hour',
              label: 'Five hours',
              usedPercent: 10,
              resetAtMs,
              resetLabel: new Date(resetAtMs).toISOString(),
              resetAccuracy: 'exact',
              limitWindowSeconds: 5 * 60 * 60,
            },
          ],
        });
        mocks.getHeaderSnapshots
          .mockResolvedValueOnce({ generated_at_ms: 100, from_ms: 0, to_ms: 100, items: [] })
          .mockResolvedValueOnce({ generated_at_ms: 200, from_ms: 0, to_ms: 200, items: [] });

        const detailSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota');
        const summarySpy = vi.spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota');

        await renderAccountsPage();
        await flushPromises();

        const windowUsageBefore = mocks.getAccountWindowUsage.mock.calls.length;
        const apiRequestBefore = mocks.apiRequest.mock.calls.filter(
          ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
        ).length;

        // Advance 60s
        await act(async () => {
          vi.advanceTimersByTime(60_000);
          await Promise.resolve();
        });
        await flushPromises();

        expect(mocks.getAccountWindowUsage.mock.calls.length).toBeGreaterThan(windowUsageBefore);
        expect(detailSpy).not.toHaveBeenCalled();
        expect(summarySpy).not.toHaveBeenCalled();
        const apiRequestAfter = mocks.apiRequest.mock.calls.filter(
          ([call]) => call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL
        ).length;
        expect(apiRequestAfter).toBe(apiRequestBefore);
      } finally {
        vi.useRealTimers();
      }
    });

  describe('Codex reset credit precise FEFO consumption and fail-closed state machine', () => {
    it('selects the earliest-expiring FEFO card, includes card details in confirmation, and sends explicit creditId + single redeemRequestId', async () => {
      const nowMs = Date.now();
      const tSpy = vi.spyOn(mocks, 't');
      const file = {
        ...makeCodexFile('codex-fefo.json', 'auth-fefo-1', 'fefo@example.com'),
        id_token: { account_id: 'acct-fefo' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('placeholder-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      mocks.createCodexRedeemRequestId.mockReturnValue('redeem-uuid-fefo-1');
      vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData(1));

      const lateCredit = makeLiveRawResetCredit('cred_late_1234567890abcd', {
        granted_at: new Date(nowMs - 48 * 60 * 60 * 1000).toISOString(),
        expires_at: new Date(nowMs + 72 * 60 * 60 * 1000).toISOString(),
      });
      const earlyCredit = makeLiveRawResetCredit('cred_early_1234567890wxyz', {
        granted_at: new Date(nowMs - 12 * 60 * 60 * 1000).toISOString(),
        expires_at: new Date(nowMs + 6 * 60 * 60 * 1000).toISOString(),
      });

      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 2, credits: [lateCredit, earlyCredit] },
            bodyText: JSON.stringify({ available_count: 2, credits: [lateCredit, earlyCredit] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      expect(tSpy).toHaveBeenCalledWith(
        'codex_quota.reset_confirm_message',
        expect.objectContaining({
          name: 'fefo@example.com',
          count: 2,
          creditId: 'cred_ear…wxyz',
          expiry: expect.any(String),
          remaining: expect.any(String),
        })
      );
      expect(mocks.createCodexRedeemRequestId).toHaveBeenCalledTimes(1);
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.consumeResetCredit).toHaveBeenCalledWith(
        file,
        {
          creditId: 'cred_early_1234567890wxyz',
          redeemRequestId: 'redeem-uuid-fefo-1',
        },
        expect.any(Function),
        expect.anything()
      );
      expect(mocks.resetQuota).toHaveBeenCalledWith('auth-fefo-1', expect.anything());
      const audits = getCodexResetCreditAuditEntries();
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({
        accountLabel: 'fefo@example.com',
        accountId: 'acct-fefo',
        creditId: 'cred_early_1234567890wxyz',
        consumedCreditId: 'cred_early_1234567890wxyz',
        redeemRequestId: 'redeem-uuid-fefo-1',
        selectionMode: 'auto_fefo',
        selectedWasEarliest: true,
        outcome: 'reset',
        gatewayResetStatus: 'success',
      });
    });

    it('aborts fail-closed during pre-submit revalidation without switching cards when confirmed credit disappears', async () => {
      const nowMs = Date.now();
      const file = makeCodexFile('codex-reval.json', 'auth-reval-1', 'reval@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-early-gone')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      const creditA = makeLiveRawResetCredit('cred-early-gone', {
        expires_at: new Date(nowMs + 2 * 60 * 60 * 1000).toISOString(),
      });
      const creditB = makeLiveRawResetCredit('cred-later-still-there', {
        expires_at: new Date(nowMs + 48 * 60 * 60 * 1000).toISOString(),
      });

      let confirming = false;
      let detailCall = 0;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          detailCall += 1;
          if (!confirming) {
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: { available_count: 2, credits: [creditA, creditB] },
              bodyText: JSON.stringify({ available_count: 2, credits: [creditA, creditB] }),
            };
          }
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, credits: [creditB] },
            bodyText: JSON.stringify({ available_count: 1, credits: [creditB] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      confirming = true;
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(detailCall).toBe(2);
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_selected_credit_unavailable'),
        'warning'
      );
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(1);
      expect(committed[storeKey]?.rateLimitResetCredits?.map((c) => c.id)).toEqual([
        'cred-later-still-there',
      ]);
    });

    it('aborts fail-closed during pre-submit revalidation when credential identity changes', async () => {
      const file = {
        ...makeCodexFile('codex-id-drift.json', 'auth-drift-1', 'drift@example.com'),
        id_token: { account_id: 'acct-original' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      // Mutate live credential account_id before user confirms.
      mocks.files = [
        {
          ...makeCodexFile('codex-id-drift.json', 'auth-drift-1', 'drift@example.com'),
          id_token: { account_id: 'acct-replaced' },
        },
      ];
      await act(async () => {
        renderer.update(<AccountsPage />);
      });
      await flushPromises();

      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_revalidation_identity_changed:drift@example.com',
        'error'
      );
    });

    it('does not wipe remaining valid credits when upstream returns no_credit for target credit_id', async () => {
      const file = makeCodexFile('codex-nocredit-keep.json', 'auth-nck-1', 'nck@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailEvidenceAtMs: Date.now(),
          rateLimitResetCredits: [makeResetCredit('cred-gone-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      const cred1 = makeLiveRawResetCredit('cred-gone-1', {
        expires_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      const cred2 = makeLiveRawResetCredit('cred-valid-2', {
        expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      });

      let afterConsume = false;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          if (!afterConsume) {
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: { available_count: 2, credits: [cred1, cred2] },
              bodyText: JSON.stringify({ available_count: 2, credits: [cred1, cred2] }),
            };
          }
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, credits: [cred2] },
            bodyText: JSON.stringify({ available_count: 1, credits: [cred2] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      mocks.consumeResetCredit.mockImplementationOnce(async () => {
        afterConsume = true;
        return {
          statusCode: 200,
          outcome: 'no_credit',
          code: 'no_credit',
          redeemRequestId: 'mock-redeem-req-1',
          requestedCreditId: 'cred-gone-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
        };
      });
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.rateLimitResetCreditsAvailableCount).toBe(1);
      expect(committed[storeKey]?.rateLimitResetCredits?.map((c) => c.id)).toEqual(['cred-valid-2']);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_selected_credit_unavailable'),
        'warning'
      );
    });

    it('warns clearly on consumedCreditMismatch without double-consuming', async () => {
      const file = makeCodexFile('codex-mismatch.json', 'auth-mm-1', 'mismatch@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      vi.spyOn(CODEX_CONFIG, 'fetchQuota').mockResolvedValue(makeCodexQuotaData(1));
      mocks.consumeResetCredit.mockResolvedValueOnce({
        statusCode: 200,
        outcome: 'reset',
        code: 'reset',
        redeemRequestId: 'mock-redeem-req-1',
        requestedCreditId: 'default-cred',
        consumedCreditId: 'unexpected-cred-999',
        consumedCreditMismatch: true,
        windowsReset: 2,
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_consumed_credit_mismatch'),
        'warning'
      );
      const audits = getCodexResetCreditAuditEntries();
      expect(audits[0]).toMatchObject({
        creditId: 'default-cred',
        consumedCreditId: 'unexpected-cred-999',
        reason: 'consumed_credit_mismatch',
      });
    });

    it('fails closed on unsupported_credit_id without fallback POST or gateway reset', async () => {
      const file = makeCodexFile('codex-unsup.json', 'auth-unsup-1', 'unsup@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      mocks.consumeResetCredit.mockResolvedValueOnce({
        statusCode: 422,
        outcome: 'unsupported_credit_id',
        redeemRequestId: 'mock-redeem-req-1',
        requestedCreditId: 'default-cred',
        consumedCreditId: null,
        consumedCreditMismatch: false,
        errorMessage: '422 Extra inputs are not permitted: credit_id',
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_unsupported_credit_id:unsup@example.com',
        'error'
      );
    });

    it('reconciles outcome_unknown read-only when target credit became redeemed without auto-clearing cooldowns', async () => {
      const file = makeCodexFile('codex-unk-redeemed.json', 'auth-unk-1', 'unk1@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailEvidenceAtMs: Date.now(),
          rateLimitResetCredits: [makeResetCredit('cred-unk-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();
      const summarySpy = vi
        .spyOn(CODEX_SUMMARY_CONFIG, 'fetchQuota')
        .mockResolvedValue(makeCodexQuotaData(1));

      const cred1 = makeLiveRawResetCredit('cred-unk-1', {
        expires_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      });
      const cred2 = makeLiveRawResetCredit('cred-unk-2', {
        expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
      });

      let afterConsume = false;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          if (!afterConsume) {
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: { available_count: 2, credits: [cred1, cred2] },
              bodyText: JSON.stringify({ available_count: 2, credits: [cred1, cred2] }),
            };
          }
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: {
              available_count: 1,
              credits: [
                { ...cred1, status: 'redeemed', redeemed_at: new Date().toISOString() },
                cred2,
              ],
            },
            bodyText: '{}',
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      mocks.consumeResetCredit.mockImplementationOnce(async () => {
        afterConsume = true;
        return {
          statusCode: 504,
          outcome: 'outcome_unknown',
          redeemRequestId: 'mock-redeem-req-1',
          requestedCreditId: 'cred-unk-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: '504 Gateway Timeout',
        };
      });
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(summarySpy).toHaveBeenCalledTimes(1);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_unknown_target_redeemed'),
        'warning'
      );
      const audits = getCodexResetCreditAuditEntries();
      expect(audits[0]).toMatchObject({
        outcome: 'outcome_unknown',
        reconciliationStatus: 'target_redeemed',
        gatewayResetStatus: 'skipped',
        managerCooldownStatus: 'skipped',
      });
    });

    it('records pending unknown-outcome guard when reconciliation fails and blocks immediate retry until refreshed', async () => {
      const file = makeCodexFile('codex-unk-guard.json', 'auth-unk-guard', 'unkguard@example.com');
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
          rateLimitResetCredits: [makeResetCredit('cred-guard-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      let reconcileMode: 'live' | 'fail' = 'live';
      let detailCalls = 0;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          detailCalls += 1;
          if (reconcileMode === 'fail') {
            throw new Error('503 Upstream unavailable');
          }
          const liveCred = makeLiveRawResetCredit('cred-guard-1');
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, credits: [liveCred] },
            bodyText: JSON.stringify({ available_count: 1, credits: [liveCred] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      mocks.consumeResetCredit.mockImplementationOnce(async () => {
        reconcileMode = 'fail';
        return {
          statusCode: null,
          outcome: 'outcome_unknown',
          redeemRequestId: 'mock-redeem-req-1',
          requestedCreditId: 'cred-guard-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: 'network timeout',
        };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_unknown_unresolved'),
        'warning'
      );
      const committed = applyCodexQuotaCommits();
      expect(committed[storeKey]?.resetCreditsDetailStale).toBe(true);

      // Immediate second click runs live read-only GET reconciliation, stays blocked on unresolved_unknown without calling POST.
      const detailCallsBeforeGuardCheck = detailCalls;
      mocks.showConfirmation.mockClear();
      mocks.showNotification.mockClear();
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(detailCalls).toBe(detailCallsBeforeGuardCheck + 1);
      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_pending_unknown_guard'),
        'warning'
      );
    });

    it('closes confirmation and immediately releases account lock if component unmounts while modal is open', async () => {
      const file = {
        ...makeCodexFile('codex-unmount.json', 'auth-unmount-1', 'unmount@example.com'),
        id_token: { account_id: 'acct-unmount-1' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
        accountId: 'acct-unmount-1',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
          rateLimitResetCredits: [makeResetCredit('default-cred')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(isCodexResetCreditLocked(lockKey)).toBe(true);
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        renderer.unmount();
      });

      expect(mocks.hideConfirmation).toHaveBeenCalledTimes(1);
      expect(isCodexResetCreditLocked(lockKey)).toBe(false);

      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.resetQuota).not.toHaveBeenCalled();
    });

    it('closes confirmation and releases lock immediately when connectionFingerprint switches while modal is open', async () => {
      const file = {
        ...makeCodexFile('codex-switch-conn.json', 'auth-sw-1', 'switch@example.com'),
        id_token: { account_id: 'acct-switch-1' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
        accountId: 'acct-switch-1',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
          rateLimitResetCredits: [makeResetCredit('default-cred')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      expect(isCodexResetCreditLocked(lockKey)).toBe(true);

      mocks.apiBase = 'http://cpa-b.local:8317';
      await act(async () => {
        renderer.update(<AccountsPage />);
      });
      await flushPromises();

      expect(mocks.hideConfirmation).toHaveBeenCalledTimes(1);
      expect(isCodexResetCreditLocked(lockKey)).toBe(false);
    });

    it('does not let silent auto-fetch or unreconciled refreshes clear the pending unknown-outcome guard, and clears only on verified live reconciliation', async () => {
      const file = {
        ...makeCodexFile('codex-guard-verify.json', 'auth-gv-1', 'guardverify@example.com'),
        id_token: { account_id: 'acct-gv-1' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
        accountId: 'acct-gv-1',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: Date.now(),
          rateLimitResetCredits: [makeResetCredit('cred-gv-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      let detailMode: 'initial' | 'fail' | 'account_mismatch' | 'resolved' = 'initial';
      let detailCalls = 0;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          detailCalls += 1;
          if (detailMode === 'fail') {
            throw new Error('503 Upstream unavailable');
          }
          if (detailMode === 'account_mismatch') {
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: {
                available_count: 1,
                account_id: 'acct-wrong-owner',
                credits: [makeLiveRawResetCredit('cred-gv-1', { account_id: 'acct-wrong-owner' })],
              },
              bodyText: '{}',
            };
          }
          const liveCred = makeLiveRawResetCredit('cred-gv-1', { account_id: 'acct-gv-1' });
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: {
              available_count: 1,
              account_id: 'acct-gv-1',
              credits: [liveCred],
            },
            bodyText: JSON.stringify({ available_count: 1, credits: [liveCred] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      mocks.consumeResetCredit.mockImplementationOnce(async () => {
        detailMode = 'fail';
        return {
          statusCode: null,
          outcome: 'outcome_unknown',
          redeemRequestId: 'mock-redeem-req-1',
          requestedCreditId: 'cred-gv-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: 'network timeout',
        };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmation = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirmation.onConfirm();
      });
      await flushPromises();

      expect(getCodexResetPendingIntent(lockKey)).not.toBeNull();
      const callsAfterUnresolved = detailCalls;

      // Re-rendering with stale detail evidence MUST NOT auto-fetch or clear the guard silently.
      detailMode = 'resolved';
      await act(async () => {
        renderer.update(<AccountsPage />);
      });
      await flushPromises();
      expect(detailCalls).toBe(callsAfterUnresolved);
      expect(getCodexResetPendingIntent(lockKey)).not.toBeNull();

      // Explicit manual detail quota refresh with mismatched account MUST NOT clear the guard.
      const fetchQuotaSpy = vi.spyOn(CODEX_CONFIG, 'fetchQuota');
      fetchQuotaSpy.mockResolvedValueOnce({
        ...makeCodexQuotaData(1),
        resetCreditsObservation: {
          availableCount: 1,
          credits: [makeResetCredit('cred-gv-1')],
          rawCredits: [
            {
              id: 'cred-gv-1',
              resetType: 'codex_rate_limits',
              status: 'available',
              grantedAt: new Date(Date.now() - 60_000).toISOString(),
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              accountId: 'acct-wrong-owner',
            },
          ],
          payloadAccountId: 'acct-wrong-owner',
          isRealtime: true,
          creditsObserved: true,
          error: null,
        },
      });
      const refreshBtn = renderer.root
        .findByType(Drawer)
        .findAllByType(Button)
        .find((node) => readText(node.props.children).includes('accounts.refresh_quota'));
      expect(refreshBtn).toBeTruthy();
      await act(async () => {
        refreshBtn?.props.onClick();
      });
      await flushPromises();
      expect(getCodexResetPendingIntent(lockKey)).not.toBeNull();

      // Live 'available' refresh is non-terminal (still_available_unverified) and MUST keep guard active.
      fetchQuotaSpy.mockResolvedValueOnce({
        ...makeCodexQuotaData(1),
        resetCreditsObservation: {
          availableCount: 1,
          credits: [makeResetCredit('cred-gv-1')],
          rawCredits: [
            {
              id: 'cred-gv-1',
              resetType: 'codex_rate_limits',
              status: 'available',
              grantedAt: new Date(Date.now() - 60_000).toISOString(),
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              accountId: 'acct-gv-1',
            },
          ],
          payloadAccountId: 'acct-gv-1',
          isRealtime: true,
          creditsObserved: true,
          error: null,
        },
      });
      await act(async () => {
        refreshBtn?.props.onClick();
      });
      await flushPromises();
      expect(getCodexResetPendingIntent(lockKey)?.status).toBe('still_available_unverified');

      // Explicit manual detail quota refresh with terminal 'redeemed' observation DOES clear the guard.
      fetchQuotaSpy.mockResolvedValueOnce({
        ...makeCodexQuotaData(0),
        resetCreditsObservation: {
          availableCount: 0,
          credits: [],
          rawCredits: [
            {
              id: 'cred-gv-1',
              resetType: 'codex_rate_limits',
              status: 'redeemed',
              grantedAt: new Date(Date.now() - 60_000).toISOString(),
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              redeemedAt: new Date().toISOString(),
              accountId: 'acct-gv-1',
            },
          ],
          payloadAccountId: 'acct-gv-1',
          isRealtime: true,
          creditsObserved: true,
          error: null,
        },
      });
      await act(async () => {
        refreshBtn?.props.onClick();
      });
      await flushPromises();
      expect(getCodexResetPendingIntent(lockKey)).toBeNull();
    });

    it('blocks concurrent consume across two credentials sharing the same ChatGPT accountId', async () => {
      const fileA = {
        ...makeCodexFile('codex-acct-a.json', 'auth-a', 'shared-a@example.com'),
        id_token: { account_id: 'acct-shared-lock' },
      };
      const fileB = {
        ...makeCodexFile('codex-acct-b.json', 'auth-b', 'shared-b@example.com'),
        id_token: { account_id: 'acct-shared-lock' },
      };
      mocks.files = [fileA, fileB];
      const storeKeyA = CODEX_CONFIG.getStoreKey?.(fileA) ?? fileA.name;
      const storeKeyB = CODEX_CONFIG.getStoreKey?.(fileB) ?? fileB.name;
      mocks.quotaState.codexQuota = {
        [storeKeyA]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          ...buildQuotaCredentialIdentity(fileA),
          fetchedAtMs: 1,
        },
        [storeKeyB]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          ...buildQuotaCredentialIdentity(fileB),
          fetchedAtMs: 1,
        },
      };

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, fileA.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);

      // Switch to second credential of the SAME account while first transaction holds account lock.
      await openCodexQuotaTab(renderer, fileB.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_already_in_progress:shared-b@example.com',
        'info'
      );
    });

    it('keeps codexQuota store immutable when live reset-credits response has an account mismatch', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-mismatch.json', 'auth-mm-1', 'mismatch@example.com'),
        id_token: { account_id: 'acct-expected' },
      };
      mocks.files = [file];
      installCodexQuotaStoreMutationMock();
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const initialCredit = makeResetCredit('cred-original-keep');
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          rateLimitResetCredits: [initialCredit],
          resetCreditsDetailEvidenceAtMs: nowMs,
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };

      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: {
              account_id: 'acct-foreign',
              available_count: 5,
              credits: [
                makeLiveRawResetCredit('cred-foreign-1', {
                  expires_at: new Date(nowMs + 3600_000).toISOString(),
                }),
              ],
            },
            bodyText: JSON.stringify({
              account_id: 'acct-foreign',
              available_count: 5,
              credits: [
                makeLiveRawResetCredit('cred-foreign-1', {
                  expires_at: new Date(nowMs + 3600_000).toISOString(),
                }),
              ],
            }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_account_mismatch:mismatch@example.com',
        'error'
      );
      const storedQuota = (mocks.quotaState.codexQuota as Record<string, CodexQuotaState>)[
        storeKey
      ];
      expect(storedQuota?.rateLimitResetCreditsAvailableCount).toBe(2);
      expect(storedQuota?.rateLimitResetCredits?.map((c) => c.id)).toEqual(['cred-original-keep']);
      expect(getCodexResetCreditAuditEntries()[0]).toMatchObject({
        outcome: 'verification_failed',
        reason: 'account_mismatch',
      });
    });

    it('aborts fail-closed without calling consume when lock lease is lost right before POST', async () => {
      const storageMap = new Map<string, string>();
      const mockStorage: Storage = {
        get length() {
          return storageMap.size;
        },
        clear: () => storageMap.clear(),
        getItem: (key: string) => storageMap.get(key) ?? null,
        key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        },
      };
      vi.stubGlobal('localStorage', mockStorage);
      try {
        const nowMs = Date.now();
        const file = {
          ...makeCodexFile('codex-lease-lost.json', 'auth-lease-1', 'lease@example.com'),
          id_token: { account_id: 'acct-lease-lost' },
        };
        mocks.files = [file];
        const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
        mocks.quotaState.codexQuota = {
          [storeKey]: {
            status: 'success',
            windows: [],
            rateLimitResetCreditsAvailableCount: 1,
            resetCreditsDetailEvidenceAtMs: nowMs,
            rateLimitResetCredits: [makeResetCredit('cred-lease-1')],
            ...buildQuotaCredentialIdentity(file),
            fetchedAtMs: 1,
          },
        };
        const connFp =
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '';
        const lockKey = buildCodexResetCreditLockKey({
          connectionFingerprint: connFp,
          accountId: 'acct-lease-lost',
          storeKey,
        });

        let detailFetches = 0;
        mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
          if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
            detailFetches += 1;
            if (detailFetches === 2) {
              // Simulate another tab taking over the lease during Phase 3 revalidation.
              mockStorage.setItem(
                `cpamp:codex-reset-credit-lock:${lockKey}`,
                JSON.stringify({
                  ownerId: 'competing-tab-owner',
                  acquiredAtMs: Date.now(),
                  expiresAtMs: Date.now() + 60_000,
                })
              );
            }
            const card = makeLiveRawResetCredit('cred-lease-1', {
              expires_at: new Date(nowMs + 3600_000).toISOString(),
            });
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: { available_count: 1, credits: [card] },
              bodyText: JSON.stringify({ available_count: 1, credits: [card] }),
            };
          }
          return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
        });

        const renderer = await renderAccountsPage();
        await openCodexQuotaTab(renderer, file.name);
        await act(async () => {
          renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        });
        await flushPromises();
        expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);

        const confirmOptions = mocks.showConfirmation.mock.calls[0]?.[0] as {
          onConfirm?: () => Promise<void>;
        };
        await act(async () => {
          await confirmOptions.onConfirm?.();
        });
        await flushPromises();

        expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
        expect(mocks.showNotification).toHaveBeenCalledWith(
          'codex_quota.reset_already_in_progress:lease@example.com',
          'warning'
        );
        expect(getCodexResetCreditAuditEntries()[0]).toMatchObject({
          outcome: 'locked',
          reason: 'lock_lease_lost',
        });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('renews the account lock via 20s keepalive while confirmation modal stays open and stops on cancel', async () => {
      vi.useFakeTimers();
      try {
        const baseNow = Date.parse('2026-12-03T12:00:00.000Z');
        vi.setSystemTime(baseNow);
        const file = {
          ...makeCodexFile('codex-keepalive.json', 'auth-ka-1', 'keepalive@example.com'),
          id_token: { account_id: 'acct-keepalive' },
        };
        mocks.files = [file];
        const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
        mocks.quotaState.codexQuota = {
          [storeKey]: {
            status: 'success',
            windows: [],
            rateLimitResetCreditsAvailableCount: 1,
            resetCreditsDetailEvidenceAtMs: baseNow,
            rateLimitResetCredits: [makeResetCredit('cred-ka-1')],
            ...buildQuotaCredentialIdentity(file),
            fetchedAtMs: 1,
          },
        };
        const connFp =
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '';
        const lockKey = buildCodexResetCreditLockKey({
          connectionFingerprint: connFp,
          accountId: 'acct-keepalive',
          storeKey,
        });
        mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
          if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
            const card = makeLiveRawResetCredit('cred-ka-1', {
              expires_at: new Date(baseNow + 4 * 3600_000).toISOString(),
            });
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: { available_count: 1, credits: [card] },
              bodyText: JSON.stringify({ available_count: 1, credits: [card] }),
            };
          }
          return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
        });

        const renderer = await renderAccountsPage();
        await openCodexQuotaTab(renderer, file.name);
        await act(async () => {
          renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        });
        await flushPromises();
        expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);

        // Advance 70s (> 60s initial TTL): keepalive must have renewed the lease multiple times.
        await act(async () => {
          vi.advanceTimersByTime(70_000);
        });
        expect(isCodexResetCreditLocked(lockKey, Date.now())).toBe(true);

        const confirmOptions = mocks.showConfirmation.mock.calls[0]?.[0] as {
          onCancel?: () => void;
        };
        await act(async () => {
          confirmOptions.onCancel?.();
        });
        expect(isCodexResetCreditLocked(lockKey, Date.now())).toBe(false);

        // Further timer ticks must not resurrect a released lock.
        await act(async () => {
          vi.advanceTimersByTime(40_000);
        });
        expect(isCodexResetCreditLocked(lockKey, Date.now())).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('suppresses stale notifications after unmount mid-consume while still recording audit and releasing lock', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-unmount-mid.json', 'auth-um-1', 'unmount-mid@example.com'),
        id_token: { account_id: 'acct-unmount-mid' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-um-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      const connFp =
        createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '';
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint: connFp,
        accountId: 'acct-unmount-mid',
        storeKey,
      });

      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          const card = makeLiveRawResetCredit('cred-um-1', {
            expires_at: new Date(nowMs + 3600_000).toISOString(),
          });
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, credits: [card] },
            bodyText: JSON.stringify({ available_count: 1, credits: [card] }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const deferred: { resolve?: (value: ConsumeCodexResetCreditResult) => void } = {};
      mocks.consumeResetCredit.mockImplementationOnce(
        () =>
          new Promise<ConsumeCodexResetCreditResult>((resolve) => {
            deferred.resolve = resolve;
          })
      );

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);

      const confirmOptions = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm?: () => Promise<void>;
      };
      const confirmPromise = confirmOptions.onConfirm?.();
      await flushPromises();
      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(getCodexResetPendingIntent(lockKey)?.status).toBe('in_flight');

      // Unmount while POST /consume is in flight, then resolve upstream response.
      await act(async () => {
        renderer.unmount();
      });
      mocks.showNotification.mockClear();
      deferred.resolve?.({
        statusCode: 200,
        outcome: 'nothing_to_reset',
        code: 'nothing_to_reset',
        redeemRequestId: 'redeem-um-1',
        requestedCreditId: 'cred-um-1',
        consumedCreditMismatch: false,
      });
      await confirmPromise;
      await flushPromises();

      expect(mocks.showNotification).not.toHaveBeenCalled();
      expect(getCodexResetPendingIntent(lockKey)).toBeNull();
      expect(isCodexResetCreditLocked(lockKey)).toBe(false);
      expect(getCodexResetCreditAuditEntries().some((e) => e.outcome === 'nothing_to_reset')).toBe(
        true
      );
    });
    it('keeps guard active on still_available_unverified after timeout and strictly reuses exact (creditId, redeemRequestId) on confirmed retry', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-same-intent.json', 'auth-si-1', 'sameintent@example.com'),
        id_token: { account_id: 'acct-same-intent' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
        accountId: 'acct-same-intent',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 2,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-target-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();
      mocks.createCodexRedeemRequestId
        .mockReturnValueOnce('req-uuid-1')
        .mockReturnValueOnce('req-uuid-should-never-be-minted');

      const credTarget = makeLiveRawResetCredit('cred-target-1', {
        expires_at: new Date(nowMs + 2 * 3600_000).toISOString(),
      });
      const credLater = makeLiveRawResetCredit('cred-later-2', {
        expires_at: new Date(nowMs + 48 * 3600_000).toISOString(),
      });
      // Simulate a new earlier-expiring card appearing before retry to verify retry NEVER switches cards!
      const credEvenEarlier = makeLiveRawResetCredit('cred-earlier-0', {
        expires_at: new Date(nowMs + 30 * 60_000).toISOString(),
      });

      let includeEvenEarlier = false;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          const credits = includeEvenEarlier
            ? [credEvenEarlier, credTarget, credLater]
            : [credTarget, credLater];
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: credits.length, account_id: 'acct-same-intent', credits },
            bodyText: JSON.stringify({
              available_count: credits.length,
              account_id: 'acct-same-intent',
              credits,
            }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      // Attempt 1 times out; live reconciliation GET sees credTarget still available -> non-terminal still_available_unverified.
      mocks.consumeResetCredit
        .mockResolvedValueOnce({
          statusCode: null,
          outcome: 'outcome_unknown',
          redeemRequestId: 'req-uuid-1',
          requestedCreditId: 'cred-target-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: '504 Gateway Timeout',
        })
        .mockResolvedValueOnce({
          statusCode: 200,
          outcome: 'already_redeemed',
          code: 'already_redeemed',
          redeemRequestId: 'req-uuid-1',
          requestedCreditId: 'cred-target-1',
          consumedCreditId: 'cred-target-1',
          consumedCreditMismatch: false,
        });

      const tSpy = vi.spyOn(mocks, 't');
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const firstConfirm = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await firstConfirm.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
        creditId: 'cred-target-1',
        redeemRequestId: 'req-uuid-1',
        status: 'still_available_unverified',
      });

      // Attempt 2: even with cred-earlier-0 present, user sees same-intent retry warning & reuses EXACT (cred-target-1, req-uuid-1).
      includeEvenEarlier = true;
      mocks.showConfirmation.mockClear();
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      expect(mocks.showConfirmation.mock.calls[0]?.[0]).toMatchObject({
        title: 'codex_quota.reset_pending_retry_confirm_title',
        variant: 'danger',
      });
      expect(tSpy).toHaveBeenCalledWith(
        'codex_quota.reset_pending_retry_confirm_message',
        expect.objectContaining({
          redeemRequestId: 'req-uuid-1',
        })
      );
      expect(mocks.createCodexRedeemRequestId).toHaveBeenCalledTimes(1);

      const retryConfirm = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await retryConfirm.onConfirm();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(2);
      expect(mocks.consumeResetCredit.mock.calls[1]?.[1]).toEqual({
        creditId: 'cred-target-1',
        redeemRequestId: 'req-uuid-1',
      });
      expect(getCodexResetPendingIntent(lockKey)).toBeNull();
    });

    it('blocks retry when pending credit is observed in redeeming state without clearing guard or cooldowns', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-redeeming.json', 'auth-rdm-1', 'redeeming@example.com'),
        id_token: { account_id: 'acct-redeeming' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
        accountId: 'acct-redeeming',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-rdm-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();

      let afterConsume = false;
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          const card = afterConsume
            ? makeLiveRawResetCredit('cred-rdm-1', {
                status: 'redeeming',
                redeem_started_at: new Date().toISOString(),
              })
            : makeLiveRawResetCredit('cred-rdm-1');
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, account_id: 'acct-redeeming', credits: [card] },
            bodyText: JSON.stringify({
              available_count: 1,
              account_id: 'acct-redeeming',
              credits: [card],
            }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });
      mocks.consumeResetCredit.mockImplementationOnce(async () => {
        afterConsume = true;
        return {
          statusCode: null,
          outcome: 'outcome_unknown',
          redeemRequestId: 'req-rdm-1',
          requestedCreditId: 'cred-rdm-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: '504 Gateway Timeout',
        };
      });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirm1 = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      await act(async () => {
        await confirm1.onConfirm();
      });
      await flushPromises();

      expect(mocks.resetQuota).not.toHaveBeenCalled();
      expect(getCodexResetPendingIntent(lockKey)?.status).toBe('target_redeeming');
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_unknown_target_redeeming'),
        'warning'
      );

      // Second click while status is still 'redeeming' blocks retry cleanly.
      mocks.showConfirmation.mockClear();
      mocks.showNotification.mockClear();
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(getCodexResetPendingIntent(lockKey)?.status).toBe('target_redeeming');
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_unknown_target_redeeming'),
        'warning'
      );
    });

    it('persists write-ahead in_flight intent before POST, survives reload/unmount, and reconciles on new mount/tab even after lease expiry', async () => {
      const storageMap = new Map<string, string>();
      const mockStorage: Storage = {
        get length() {
          return storageMap.size;
        },
        clear: () => storageMap.clear(),
        getItem: (key: string) => storageMap.get(key) ?? null,
        key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        },
      };
      vi.stubGlobal('localStorage', mockStorage);
      try {
        const nowMs = Date.now();
        const file = {
          ...makeCodexFile('codex-reload.json', 'auth-rel-1', 'reload@example.com'),
          id_token: { account_id: 'acct-reload' },
        };
        mocks.files = [file];
        const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
        const lockKey = buildCodexResetCreditLockKey({
          connectionFingerprint:
            createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
          accountId: 'acct-reload',
          storeKey,
        });
        mocks.quotaState.codexQuota = {
          [storeKey]: {
            status: 'success',
            windows: [],
            rateLimitResetCreditsAvailableCount: 1,
            resetCreditsDetailEvidenceAtMs: nowMs,
            rateLimitResetCredits: [makeResetCredit('cred-rel-1')],
            ...buildQuotaCredentialIdentity(file),
            fetchedAtMs: 1,
          },
        };
        mocks.createCodexRedeemRequestId.mockReturnValue('req-reload-1');

        let liveStatus: 'available' | 'redeemed' = 'available';
        mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
          if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
            const card = makeLiveRawResetCredit('cred-rel-1', {
              status: liveStatus,
              ...(liveStatus === 'redeemed' ? { redeemed_at: new Date().toISOString() } : {}),
            });
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: {
                available_count: liveStatus === 'available' ? 1 : 0,
                account_id: 'acct-reload',
                credits: [card],
              },
              bodyText: '{}',
            };
          }
          return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
        });

        // Keep POST hanging (simulating browser close / page reload mid-flight).
        mocks.consumeResetCredit.mockImplementationOnce(
          () => new Promise<ConsumeCodexResetCreditResult>(() => {})
        );

        const renderer1 = await renderAccountsPage();
        await openCodexQuotaTab(renderer1, file.name);
        await act(async () => {
          renderer1.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        });
        await flushPromises();
        const confirm1 = mocks.showConfirmation.mock.calls[0]?.[0] as {
          onConfirm: () => Promise<void>;
        };
        void confirm1.onConfirm();
        await flushPromises();

        expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
        // Write-ahead in_flight intent is already persisted in localStorage before POST resolves.
        expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
          creditId: 'cred-rel-1',
          redeemRequestId: 'req-reload-1',
          status: 'in_flight',
        });

        // Unmount (reload) without settling POST; in_flight intent survives in shared localStorage.
        await act(async () => {
          renderer1.unmount();
        });
        expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
          creditId: 'cred-rel-1',
          redeemRequestId: 'req-reload-1',
          status: 'in_flight',
        });

        // Simulate lock lease from old tab having expired while pending intent stays visible across tabs.
        // Simulate full page reload (clearing process-local memory while preserving persisted localStorage)
        // with an expired lock lease from the old tab.
        const persistedEntries = Array.from(storageMap.entries());
        resetCodexResetCreditLocksForTests();
        for (const [k, v] of persistedEntries) {
          mockStorage.setItem(k, v);
        }
        for (const [key] of persistedEntries) {
          if (!key.startsWith('cpamp:codex-reset-credit-lock:')) continue;
          mockStorage.setItem(key, JSON.stringify({
            ownerId: 'crashed-tab-owner', acquiredAtMs: 1_000, expiresAtMs: 2_000,
          }));
        }
        // On newly loaded tab, upstream completed redemption; clicking Reset reconciles live GET,
        // clears pending guard without calling POST or clearing cooldowns.
        liveStatus = 'redeemed';
        mocks.showConfirmation.mockClear();
        mocks.showNotification.mockClear();
        const renderer2 = await renderAccountsPage();
        await openCodexQuotaTab(renderer2, file.name);
        await act(async () => {
          renderer2.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        });
        await flushPromises();

        expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
        expect(mocks.showConfirmation).not.toHaveBeenCalled();
        expect(mocks.resetQuota).not.toHaveBeenCalled();
        expect(getCodexResetPendingIntent(lockKey)).toBeNull();
        expect(mocks.showNotification).toHaveBeenCalledWith(
          expect.stringContaining('codex_quota.reset_unknown_target_redeemed'),
          'warning'
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });
    it('surfaces Tab 1 pending intent in Tab 2 after lease expiry and enforces exact (creditId, redeemRequestId) on retry', async () => {
      const storageMap = new Map<string, string>();
      const mockStorage: Storage = {
        get length() {
          return storageMap.size;
        },
        clear: () => storageMap.clear(),
        getItem: (key: string) => storageMap.get(key) ?? null,
        key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        setItem: (key: string, value: string) => {
          storageMap.set(key, String(value));
        },
      };
      vi.stubGlobal('localStorage', mockStorage);
      try {
        const nowMs = Date.now();
        const file = {
          ...makeCodexFile('codex-crosstab.json', 'auth-ct-1', 'crosstab@example.com'),
          id_token: { account_id: 'acct-crosstab' },
        };
        mocks.files = [file];
        const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
        const lockKey = buildCodexResetCreditLockKey({
          connectionFingerprint:
            createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
          accountId: 'acct-crosstab',
          storeKey,
        });
        mocks.quotaState.codexQuota = {
          [storeKey]: {
            status: 'success',
            windows: [],
            rateLimitResetCreditsAvailableCount: 2,
            resetCreditsDetailEvidenceAtMs: nowMs,
            rateLimitResetCredits: [makeResetCredit('cred-tab1-c1')],
            ...buildQuotaCredentialIdentity(file),
            fetchedAtMs: 1,
          },
        };
        mocks.createCodexRedeemRequestId.mockReturnValue('req-should-not-mint-tab2');

        // Simulate Tab 1 having persisted an in_flight intent + expired lease in shared localStorage.
        mockStorage.setItem(
          `cpamp:codex-reset-credit-lock:${lockKey}`,
          JSON.stringify({
            ownerId: 'tab-1-owner',
            acquiredAtMs: 1_000,
            expiresAtMs: 2_000,
          })
        );
        mockStorage.setItem(
          `cpamp:codex-reset-pending:v2:${lockKey}`,
          JSON.stringify({
            lockKey,
            transactionId: 'tx-tab-1',
            ownerId: 'tab-1-owner',
            creditId: 'cred-tab1-c1',
            redeemRequestId: 'req-tab1-r1',
            accountId: 'acct-crosstab',
            authIndex: 'auth-ct-1',
            expiresAtMs: nowMs + 7200_000,
            status: 'in_flight',
            createdAtMs: 1_500,
            updatedAtMs: 1_500,
            lastCheckedAtMs: 1_500,
            lastObservedCreditStatus: 'available',
          })
        );

        const c1 = makeLiveRawResetCredit('cred-tab1-c1', {
          expires_at: new Date(nowMs + 7200_000).toISOString(),
        });
        const cEarlier = makeLiveRawResetCredit('cred-tab2-c0', {
          expires_at: new Date(nowMs + 1800_000).toISOString(),
        });
        mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
          if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
            return {
              statusCode: 200,
              hasStatusCode: true,
              header: {},
              body: {
                available_count: 2,
                account_id: 'acct-crosstab',
                credits: [cEarlier, c1],
              },
              bodyText: '{}',
            };
          }
          return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
        });

        const tSpy = vi.spyOn(mocks, 't');
        const rendererTab2 = await renderAccountsPage();
        await openCodexQuotaTab(rendererTab2, file.name);
        await act(async () => {
          rendererTab2.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
        });
        await flushPromises();

        expect(mocks.createCodexRedeemRequestId).not.toHaveBeenCalled();
        expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
        expect(tSpy).toHaveBeenCalledWith(
          'codex_quota.reset_pending_retry_confirm_message',
          expect.objectContaining({
            redeemRequestId: 'req-tab1-r1',
          })
        );

        const retryConfirm = mocks.showConfirmation.mock.calls[0]?.[0] as {
          onConfirm: () => Promise<void>;
        };
        await act(async () => {
          await retryConfirm.onConfirm();
        });
        await flushPromises();

        expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
        expect(mocks.consumeResetCredit.mock.calls[0]?.[1]).toEqual({
          creditId: 'cred-tab1-c1',
          redeemRequestId: 'req-tab1-r1',
        });
        expect(getCodexResetPendingIntent(lockKey)).toBeNull();
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('preserves new connection transaction state, lock, and UI busy key when old deferred request resolves after connection switch', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-shared-key.json', 'auth-shared', 'shared@example.com'),
        id_token: { account_id: 'acct-shared-key' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKeyA = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint('http://cpa-a.local:8317', mocks.managementKey) ??
          '',
        accountId: 'acct-shared-key',
        storeKey,
      });
      const lockKeyB = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint('http://cpa-b.local:8317', mocks.managementKey) ??
          '',
        accountId: 'acct-shared-key',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-shared-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          const card = makeLiveRawResetCredit('cred-shared-1');
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, account_id: 'acct-shared-key', credits: [card] },
            bodyText: JSON.stringify({
              available_count: 1,
              account_id: 'acct-shared-key',
              credits: [card],
            }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const deferredA: { resolve?: (value: ConsumeCodexResetCreditResult) => void } = {};
      const deferredB: { resolve?: (value: ConsumeCodexResetCreditResult) => void } = {};
      mocks.consumeResetCredit
        .mockImplementationOnce(
          () =>
            new Promise<ConsumeCodexResetCreditResult>((resolve) => {
              deferredA.resolve = resolve;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise<ConsumeCodexResetCreditResult>((resolve) => {
              deferredB.resolve = resolve;
            })
        );

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmA = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      const promiseA = confirmA.onConfirm();
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(1);
      expect(getCodexResetPendingIntent(lockKeyA)?.status).toBe('in_flight');
      expect(renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.disabled).toBe(
        true
      );

      // Switch to Connection B sharing the exact same storeKey -> same requestKey!
      mocks.apiBase = 'http://cpa-b.local:8317';
      mocks.showConfirmation.mockClear();
      mocks.showNotification.mockClear();
      await act(async () => {
        renderer.update(<AccountsPage />);
      });
      await flushPromises();

      // UI busy key detached for Connection B while Connection A lock/intent remain isolated.
      expect(renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.disabled).toBe(
        false
      );
      expect(isCodexResetCreditLocked(lockKeyA)).toBe(true);

      // Start transaction B with the SAME requestKey on Connection B.
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      const confirmB = mocks.showConfirmation.mock.calls[0]?.[0] as {
        onConfirm: () => Promise<void>;
      };
      const promiseB = confirmB.onConfirm();
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(2);
      expect(getCodexResetPendingIntent(lockKeyB)?.status).toBe('in_flight');
      expect(isCodexResetCreditLocked(lockKeyB)).toBe(true);
      expect(renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.disabled).toBe(
        true
      );

      // Resolve Connection A's old deferred request while Connection B's transaction is active.
      deferredA.resolve?.({
        statusCode: 200,
        outcome: 'reset',
        code: 'reset',
        redeemRequestId: 'mock-redeem-req-1',
        requestedCreditId: 'cred-shared-1',
        consumedCreditId: 'cred-shared-1',
        consumedCreditMismatch: false,
        windowsReset: 2,
      });
      await promiseA;
      await flushPromises();

      // Connection A's pending intent and lock were cleaned up, WITHOUT touching Connection B's busy state, lock, or intent!
      expect(getCodexResetPendingIntent(lockKeyA)).toBeNull();
      expect(isCodexResetCreditLocked(lockKeyA)).toBe(false);
      expect(getCodexResetPendingIntent(lockKeyB)?.status).toBe('in_flight');
      expect(isCodexResetCreditLocked(lockKeyB)).toBe(true);
      expect(renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.disabled).toBe(
        true
      );
      expect(mocks.showNotification).not.toHaveBeenCalled();

      // Now finish Connection B's transaction cleanly.
      deferredB.resolve?.({
        statusCode: 200,
        outcome: 'reset',
        code: 'reset',
        redeemRequestId: 'mock-redeem-req-1',
        requestedCreditId: 'cred-shared-1',
        consumedCreditId: 'cred-shared-1',
        consumedCreditMismatch: false,
        windowsReset: 2,
      });
      await promiseB;
      await flushPromises();

      expect(getCodexResetPendingIntent(lockKeyB)).toBeNull();
      expect(isCodexResetCreditLocked(lockKeyB)).toBe(false);
      expect(renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.disabled).toBe(
        false
      );
      expect(mocks.showNotification).toHaveBeenCalledWith(
        'codex_quota.reset_success:shared@example.com',
        'success'
      );
    });

    it('fails closed when upstream returns partial/truncated reset-credit list (available_count > credits.length)', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-truncated.json', 'auth-trunc-1', 'truncated@example.com'),
        id_token: { account_id: 'acct-trunc' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 5,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-trunc-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          const c1 = makeLiveRawResetCredit('cred-trunc-1');
          const c2 = makeLiveRawResetCredit('cred-trunc-2');
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 5, account_id: 'acct-trunc', credits: [c1, c2] },
            bodyText: JSON.stringify({
              available_count: 5,
              account_id: 'acct-trunc',
              credits: [c1, c2],
            }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      const tSpy = vi.spyOn(mocks, 't');
      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();

      expect(mocks.showConfirmation).not.toHaveBeenCalled();
      expect(mocks.consumeResetCredit).not.toHaveBeenCalled();
      expect(tSpy).toHaveBeenCalledWith('codex_quota.reset_verify_incomplete_details', {
        name: 'truncated@example.com',
        availableCount: 5,
        returnedCount: 2,
      });
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('codex_quota.reset_verify_incomplete_details'),
        'error'
      );
      expect(getCodexResetCreditAuditEntries()[0]).toMatchObject({
        outcome: 'verification_failed',
        reason: 'incomplete_credit_details',
      });
    });
    it('preserves pending intent across non-terminal rejected failure (e.g. HTTP 429) on same-intent retry and keeps reusing exact (creditId, redeemRequestId)', async () => {
      const nowMs = Date.now();
      const file = {
        ...makeCodexFile('codex-retry-429.json', 'auth-r429-1', 'retry429@example.com'),
        id_token: { account_id: 'acct-retry-429' },
      };
      mocks.files = [file];
      const storeKey = CODEX_CONFIG.getStoreKey?.(file) ?? file.name;
      const lockKey = buildCodexResetCreditLockKey({
        connectionFingerprint:
          createCodexInspectionConnectionFingerprint(mocks.apiBase, mocks.managementKey) ?? '',
        accountId: 'acct-retry-429',
        storeKey,
      });
      mocks.quotaState.codexQuota = {
        [storeKey]: {
          status: 'success',
          windows: [],
          rateLimitResetCreditsAvailableCount: 1,
          resetCreditsDetailEvidenceAtMs: nowMs,
          rateLimitResetCredits: [makeResetCredit('cred-r429-1')],
          ...buildQuotaCredentialIdentity(file),
          fetchedAtMs: 1,
        },
      };
      installCodexQuotaStoreMutationMock();
      mocks.createCodexRedeemRequestId
        .mockReturnValueOnce('req-r429-1')
        .mockReturnValue('req-r429-should-never-be-minted');

      const cred1 = makeLiveRawResetCredit('cred-r429-1', {
        expires_at: new Date(nowMs + 2 * 3600_000).toISOString(),
      });
      mocks.apiRequest.mockImplementation(async (call?: { url?: string }) => {
        if (call?.url === CODEX_RATE_LIMIT_RESET_CREDITS_URL) {
          return {
            statusCode: 200,
            hasStatusCode: true,
            header: {},
            body: { available_count: 1, account_id: 'acct-retry-429', credits: [cred1] },
            bodyText: JSON.stringify({
              available_count: 1,
              account_id: 'acct-retry-429',
              credits: [cred1],
            }),
          };
        }
        return { statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' };
      });

      mocks.consumeResetCredit
        .mockResolvedValueOnce({
          statusCode: null,
          outcome: 'outcome_unknown',
          redeemRequestId: 'req-r429-1',
          requestedCreditId: 'cred-r429-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: '504 Gateway Timeout',
        })
        .mockResolvedValueOnce({
          statusCode: 429,
          outcome: 'rejected',
          redeemRequestId: 'req-r429-1',
          requestedCreditId: 'cred-r429-1',
          consumedCreditId: null,
          consumedCreditMismatch: false,
          errorMessage: '429 Too Many Requests',
        })
        .mockResolvedValueOnce({
          statusCode: 200,
          outcome: 'reset',
          code: 'reset',
          redeemRequestId: 'req-r429-1',
          requestedCreditId: 'cred-r429-1',
          consumedCreditId: 'cred-r429-1',
          consumedCreditMismatch: false,
          windowsReset: 2,
        });

      const renderer = await renderAccountsPage();
      await openCodexQuotaTab(renderer, file.name);

      const hasConfirmCallback = (
        value: unknown
      ): value is { onConfirm: () => Promise<void> } =>
        typeof value === 'object' &&
        value !== null &&
        'onConfirm' in value &&
        typeof value.onConfirm === 'function';

      const confirmLatestResetDialog = async () => {
        const confirmation: unknown = mocks.showConfirmation.mock.calls[0]?.[0];
        if (!hasConfirmCallback(confirmation)) {
          throw new Error('Expected confirmation options with onConfirm callback');
        }
        await confirmation.onConfirm();
      };

      // Attempt 1: times out -> still_available_unverified.
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      await act(async () => {
        await confirmLatestResetDialog();
      });
      await flushPromises();
      expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
        creditId: 'cred-r429-1',
        redeemRequestId: 'req-r429-1',
        status: 'still_available_unverified',
      });

      // Attempt 2 (same-intent retry): fails with HTTP 429 rejected -> MUST NOT clear pending intent!
      mocks.showConfirmation.mockClear();
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      await act(async () => {
        await confirmLatestResetDialog();
      });
      await flushPromises();

      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(2);
      expect(getCodexResetPendingIntent(lockKey)).toMatchObject({
        creditId: 'cred-r429-1',
        redeemRequestId: 'req-r429-1',
        status: 'still_available_unverified',
      });
      expect(mocks.showNotification).toHaveBeenCalledWith(
        expect.stringContaining('429 Too Many Requests'),
        'error'
      );

      // Attempt 3: still reuses the exact persisted (cred-r429-1, req-r429-1) and clears on terminal reset.
      mocks.showConfirmation.mockClear();
      await act(async () => {
        renderer.root.findByProps({ 'data-quota-reset-action': 'true' }).props.onClick();
      });
      await flushPromises();
      expect(mocks.showConfirmation).toHaveBeenCalledTimes(1);
      await act(async () => {
        await confirmLatestResetDialog();
      });
      await flushPromises();
      expect(mocks.createCodexRedeemRequestId).toHaveBeenCalledTimes(1);
      expect(mocks.consumeResetCredit).toHaveBeenCalledTimes(3);
      expect(mocks.consumeResetCredit.mock.calls[2]?.[1]).toEqual({
        creditId: 'cred-r429-1',
        redeemRequestId: 'req-r429-1',
      });
      expect(getCodexResetPendingIntent(lockKey)).toBeNull();
    });
  });
  });

  describe('inline note and priority editing regression audit', () => {
    const mountWithInlineSpies = async (viewMode: 'grid' | 'table') => {
      const focusSpy = vi.fn();
      const selectSpy = vi.fn();

      let renderer: ReactTestRenderer | null = null;
      await act(async () => {
        renderer = create(<AccountsPage />, {
          createNodeMock: (element) => {
            if (element.type !== 'input') return null;
            const props = element.props as Record<string, unknown> | null;
            const noteKey = props?.['data-account-note-input'];
            const priorityKey = props?.['data-account-priority-input'];
            if (typeof noteKey !== 'string' && typeof priorityKey !== 'string') return null;
            return {
              focus: () => focusSpy(noteKey ?? priorityKey),
              select: () => selectSpy(noteKey ?? priorityKey),
              setSelectionRange: vi.fn(),
              blur: vi.fn(),
            };
          },
        });
        await Promise.resolve();
      });
      mountedAccountsRenderers.add(renderer!);
      await flushPromises();

      if (viewMode === 'grid') {
        const gridButton = renderer!.root.find(
          (node) => node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
        );
        await act(async () => {
          gridButton.props.onClick();
          await Promise.resolve();
        });
        await flushPromises();
      }

      return { renderer: renderer!, focusSpy, selectSpy };
    };

    it.each([
      { field: 'note', drafts: ['生', '生产', '生产主'], patch: { note: '生产主' } },
      { field: 'priority', drafts: ['-', '-1', '-12'], patch: { priority: -12 } },
    ])(
      'only focuses and selects the inline $field input when editing starts',
      async ({ field, drafts, patch }) => {
        const targetFile = {
          ...makeCodexFile('keystroke.json', 'auth-keystroke', 'keystroke@example.com'),
          note: '生产备用账号',
        };
        mocks.files = [targetFile];

        const selectSpy = vi.fn();
        const focusSpy = vi.fn();

        let renderer: ReactTestRenderer | null = null;
        await act(async () => {
          renderer = create(<AccountsPage />, {
            createNodeMock: (element) => {
              if (element.type !== 'input') return null;
              const props = element.props as Record<string, unknown> | null;
              const isInlineEditor =
                typeof props?.['data-account-note-input'] === 'string' ||
                typeof props?.['data-account-priority-input'] === 'string';
              if (!isInlineEditor) return null;
              return { focus: focusSpy, select: selectSpy, setSelectionRange: vi.fn() };
            },
          });
          await Promise.resolve();
        });
        mountedAccountsRenderers.add(renderer!);
        await flushPromises();

        const gridButton = renderer!.root.find(
          (node) => node.type === 'button' && node.props['aria-label'] === 'accounts.view_mode_grid'
        );
        await act(async () => {
          gridButton.props.onClick();
          await Promise.resolve();
        });
        await flushPromises();

        const targetKey = getAuthFileSelectionKey(targetFile);
        const triggerProps = { [`data-account-${field}-trigger`]: targetKey };
        const inputProps = { [`data-account-${field}-input`]: targetKey };
        await act(async () => {
          renderer!.root.findByProps(triggerProps).props.onClick({ stopPropagation: vi.fn() });
        });

        // Opening the editor focuses and selects the existing value exactly once.
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);

        for (const value of drafts) {
          await act(async () => {
            renderer!.root.findByProps(inputProps).props.onChange({ target: { value } });
          });
          expect(renderer!.root.findByProps(inputProps).props.value).toBe(value);
        }

        // Typing must not re-run the focus/select effect: a second select() would select
        // the whole field again and the next keystroke would replace it entirely.
        expect(selectSpy).toHaveBeenCalledTimes(1);
        expect(focusSpy).toHaveBeenCalledTimes(1);

        mocks.batchPatchFields.mockClear();
        await act(async () => {
          await renderer!.root.findByProps(inputProps).props.onBlur({
            currentTarget: { value: drafts[drafts.length - 1] },
          });
        });
        expect(mocks.batchPatchFields).toHaveBeenCalledWith(
          [getAuthFilePatchTarget(targetFile)],
          patch
        );
        expect(renderer!.root.findAllByProps(inputProps)).toHaveLength(0);

        // Reopening the same row must still focus/select, even though its rowKey is unchanged.
        await act(async () => {
          renderer!.root.findByProps(triggerProps).props.onClick({ stopPropagation: vi.fn() });
        });
        expect(focusSpy).toHaveBeenCalledTimes(2);
        expect(selectSpy).toHaveBeenCalledTimes(2);

        mocks.batchPatchFields.mockClear();
        await act(async () => {
          renderer!.root.findByProps(inputProps).props.onKeyDown({
            key: 'Escape',
            stopPropagation: vi.fn(),
            preventDefault: vi.fn(),
          });
        });
        expect(renderer!.root.findAllByProps(inputProps)).toHaveLength(0);
        expect(mocks.batchPatchFields).not.toHaveBeenCalled();
      }
    );

    it('supports clearing, retyping, and Enter saving for inline note in grid mode without reselecting', async () => {
      const targetFile = {
        ...makeCodexFile('note-clear-enter.json', 'auth-note-1', 'note1@example.com'),
        note: '初始中文备注',
      };
      mocks.files = [targetFile];
      const targetKey = getAuthFileSelectionKey(targetFile);
      const { renderer, focusSpy, selectSpy } = await mountWithInlineSpies('grid');

      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-note-trigger': targetKey })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledTimes(1);
      expect(renderer.root.findByProps({ 'data-account-note-input': targetKey }).props.value).toBe(
        '初始中文备注'
      );

      // Clear to empty string and retype multiple Chinese characters.
      for (const draft of ['', '新', '新备', '新备注']) {
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-note-input': targetKey })
            .props.onChange({ target: { value: draft } });
        });
        expect(renderer.root.findByProps({ 'data-account-note-input': targetKey }).props.value).toBe(
          draft
        );
      }
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledTimes(1);

      // Enter triggers currentTarget.blur() which saves the trimmed note.
      mocks.batchPatchFields.mockClear();
      await act(async () => {
        const input = renderer.root.findByProps({ 'data-account-note-input': targetKey });
        await input.props.onKeyDown({
          key: 'Enter',
          stopPropagation: vi.fn(),
          preventDefault: vi.fn(),
          currentTarget: {
            value: '新备注',
            blur: () => input.props.onBlur({ currentTarget: { value: '新备注' } }),
          },
        });
      });
      expect(mocks.batchPatchFields).toHaveBeenCalledWith(
        [getAuthFilePatchTarget(targetFile)],
        { note: '新备注' }
      );
      expect(renderer.root.findAllByProps({ 'data-account-note-input': targetKey })).toHaveLength(0);

      // Reopen, clear completely to empty string, and save on blur.
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-note-trigger': targetKey })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect(selectSpy).toHaveBeenCalledTimes(2);
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-note-input': targetKey })
          .props.onChange({ target: { value: '' } });
      });
      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await renderer.root
          .findByProps({ 'data-account-note-input': targetKey })
          .props.onBlur({ currentTarget: { value: '' } });
      });
      expect(mocks.batchPatchFields).toHaveBeenCalledWith(
        [getAuthFilePatchTarget(targetFile)],
        { note: '' }
      );
    });

    it.each(['grid', 'table'] as const)(
      'supports positive, negative, clear-and-retype, Enter save, and Escape restore for inline priority in %s mode',
      async (viewMode) => {
        const targetFile = {
          ...makeCodexFile(`prio-${viewMode}.json`, `auth-prio-${viewMode}`, 'prio@example.com'),
          priority: 5,
        };
        mocks.files = [targetFile];
        const targetKey = getAuthFileSelectionKey(targetFile);
        const { renderer, focusSpy, selectSpy } = await mountWithInlineSpies(viewMode);

        if (viewMode === 'table') {
          expect(
            renderer.root.findAllByProps({ 'data-account-note-trigger': targetKey })
          ).toHaveLength(0);
        }

        // 1) Open -> clear -> type positive multi-digit priority -> Enter save
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-priority-trigger': targetKey })
            .props.onClick({ stopPropagation: vi.fn() });
        });
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);

        for (const draft of ['', '1', '12']) {
          await act(async () => {
            renderer.root
              .findByProps({ 'data-account-priority-input': targetKey })
              .props.onChange({ target: { value: draft } });
          });
          expect(
            renderer.root.findByProps({ 'data-account-priority-input': targetKey }).props.value
          ).toBe(draft);
        }
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);

        mocks.batchPatchFields.mockClear();
        await act(async () => {
          const input = renderer.root.findByProps({ 'data-account-priority-input': targetKey });
          await input.props.onKeyDown({
            key: 'Enter',
            stopPropagation: vi.fn(),
            preventDefault: vi.fn(),
            currentTarget: {
              value: '12',
              blur: () => input.props.onBlur({ currentTarget: { value: '12' } }),
            },
          });
        });
        expect(mocks.batchPatchFields).toHaveBeenCalledWith(
          [getAuthFilePatchTarget(targetFile)],
          { priority: 12 }
        );
        expect(
          renderer.root.findAllByProps({ 'data-account-priority-input': targetKey })
        ).toHaveLength(0);

        // 2) Reopen -> type negative multi-char -> Escape + subsequent blur does not save
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-priority-trigger': targetKey })
            .props.onClick({ stopPropagation: vi.fn() });
        });
        expect(focusSpy).toHaveBeenCalledTimes(2);
        expect(selectSpy).toHaveBeenCalledTimes(2);

        for (const draft of ['-', '-1', '-12']) {
          await act(async () => {
            renderer.root
              .findByProps({ 'data-account-priority-input': targetKey })
              .props.onChange({ target: { value: draft } });
          });
          expect(
            renderer.root.findByProps({ 'data-account-priority-input': targetKey }).props.value
          ).toBe(draft);
        }
        expect(focusSpy).toHaveBeenCalledTimes(2);
        expect(selectSpy).toHaveBeenCalledTimes(2);

        mocks.batchPatchFields.mockClear();
        await act(async () => {
          const input = renderer.root.findByProps({ 'data-account-priority-input': targetKey });
          input.props.onKeyDown({
            key: 'Escape',
            stopPropagation: vi.fn(),
            preventDefault: vi.fn(),
          });
          await input.props.onBlur({ currentTarget: { value: '-12' } });
        });
        expect(mocks.batchPatchFields).not.toHaveBeenCalled();
        expect(
          renderer.root.findAllByProps({ 'data-account-priority-input': targetKey })
        ).toHaveLength(0);

        // 3) Reopen after Escape -> restores original priority '5' and focuses/selects once
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-priority-trigger': targetKey })
            .props.onClick({ stopPropagation: vi.fn() });
        });
        expect(focusSpy).toHaveBeenCalledTimes(3);
        expect(selectSpy).toHaveBeenCalledTimes(3);
        expect(
          renderer.root.findByProps({ 'data-account-priority-input': targetKey }).props.value
        ).toBe('5');
      }
    );

    it('focuses/selects once per credential when switching directly between credential A and credential B', async () => {
      const fileA = {
        ...makeCodexFile('switch-a.json', 'auth-a', 'a@example.com'),
        note: '备注A',
        priority: 1,
      };
      const fileB = {
        ...makeCodexFile('switch-b.json', 'auth-b', 'b@example.com'),
        note: '备注B',
        priority: 2,
      };
      mocks.files = [fileA, fileB];
      const keyA = getAuthFileSelectionKey(fileA);
      const keyB = getAuthFileSelectionKey(fileB);

      const { renderer, focusSpy, selectSpy } = await mountWithInlineSpies('grid');

      // Switch note directly from A to B without intermediate blur
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-note-trigger': keyA })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenNthCalledWith(1, keyA);
      expect(selectSpy).toHaveBeenNthCalledWith(1, keyA);

      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-note-input': keyA })
          .props.onChange({ target: { value: 'A草稿' } });
      });
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-note-trigger': keyB })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(renderer.root.findAllByProps({ 'data-account-note-input': keyA })).toHaveLength(0);
      expect(renderer.root.findByProps({ 'data-account-note-input': keyB }).props.value).toBe(
        '备注B'
      );
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect(selectSpy).toHaveBeenCalledTimes(2);
      expect(focusSpy).toHaveBeenNthCalledWith(2, keyB);
      expect(selectSpy).toHaveBeenNthCalledWith(2, keyB);

      for (const draft of ['B', 'B新']) {
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-note-input': keyB })
            .props.onChange({ target: { value: draft } });
        });
      }
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect(selectSpy).toHaveBeenCalledTimes(2);

      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await renderer.root
          .findByProps({ 'data-account-note-input': keyB })
          .props.onBlur({ currentTarget: { value: 'B新' } });
      });
      expect(mocks.batchPatchFields).toHaveBeenCalledTimes(1);
      expect(mocks.batchPatchFields).toHaveBeenCalledWith([getAuthFilePatchTarget(fileB)], {
        note: 'B新',
      });

      // Switch priority directly from A to B
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-trigger': keyA })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenCalledTimes(3);
      expect(selectSpy).toHaveBeenCalledTimes(3);
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-input': keyA })
          .props.onChange({ target: { value: '99' } });
      });
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-trigger': keyB })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenCalledTimes(4);
      expect(selectSpy).toHaveBeenCalledTimes(4);
      expect(renderer.root.findByProps({ 'data-account-priority-input': keyB }).props.value).toBe(
        '2'
      );
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-input': keyB })
          .props.onChange({ target: { value: '25' } });
      });
      expect(focusSpy).toHaveBeenCalledTimes(4);
      expect(selectSpy).toHaveBeenCalledTimes(4);
    });

    it.each([
      { field: 'note', draft: '失败备注', failMode: 'reject' as const },
      { field: 'note', draft: '失败备注2', failMode: 'partial' as const },
      { field: 'priority', draft: '77', failMode: 'reject' as const },
      { field: 'priority', draft: '-77', failMode: 'partial' as const },
    ])(
      'closes editor without extra focus/select and reverts display when $field save fails ($failMode)',
      async ({ field, draft, failMode }) => {
        const targetFile = {
          ...makeCodexFile('fail-save.json', 'auth-fail', 'fail@example.com'),
          note: '原备注',
          priority: 3,
        };
        mocks.files = [targetFile];
        const targetKey = getAuthFileSelectionKey(targetFile);
        const { renderer, focusSpy, selectSpy } = await mountWithInlineSpies('grid');

        const triggerProps = { [`data-account-${field}-trigger`]: targetKey };
        const inputProps = { [`data-account-${field}-input`]: targetKey };

        await act(async () => {
          renderer.root.findByProps(triggerProps).props.onClick({ stopPropagation: vi.fn() });
        });
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
          renderer.root.findByProps(inputProps).props.onChange({ target: { value: draft } });
        });
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);

        const deferred = createDeferred<{ success: number; failed: number; failedNames: never[] }>();
        mocks.batchPatchFields.mockReturnValueOnce(deferred.promise);
        mocks.showNotification.mockClear();

        let blurPromise!: Promise<void>;
        await act(async () => {
          blurPromise = renderer.root.findByProps(inputProps).props.onBlur({
            currentTarget: { value: draft },
          });
        });

        // While saving, input remains mounted & disabled without re-running focus/select
        expect(renderer.root.findByProps(inputProps).props.disabled).toBe(true);
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);

        await act(async () => {
          if (failMode === 'reject') {
            deferred.reject(new Error('save failed'));
          } else {
            deferred.resolve({ success: 0, failed: 1, failedNames: [] });
          }
          await blurPromise;
        });

        // Editor closes and reverts to original value; notification shown; no extra focus/select
        expect(renderer.root.findAllByProps(inputProps)).toHaveLength(0);
        expect(focusSpy).toHaveBeenCalledTimes(1);
        expect(selectSpy).toHaveBeenCalledTimes(1);
        expect(mocks.showNotification).toHaveBeenCalledWith(
          failMode === 'reject'
            ? 'save failed'
            : field === 'note'
              ? 'accounts.note_update_failed'
              : 'accounts.priority_update_failed',
          'error'
        );

        // Reopening shows original value and focuses/selects cleanly
        await act(async () => {
          renderer.root.findByProps(triggerProps).props.onClick({ stopPropagation: vi.fn() });
        });
        expect(focusSpy).toHaveBeenCalledTimes(2);
        expect(selectSpy).toHaveBeenCalledTimes(2);
        expect(renderer.root.findByProps(inputProps).props.value).toBe(
          field === 'note' ? '原备注' : '3'
        );
      }
    );

    it('focuses/selects once per credential across sequential blur-save and credential switch in table mode', async () => {
      const fileA = {
        ...makeCodexFile('seq-a.json', 'auth-seq-a', 'seq-a@example.com'),
        priority: 1,
      };
      const fileB = {
        ...makeCodexFile('seq-b.json', 'auth-seq-b', 'seq-b@example.com'),
        priority: 2,
      };
      mocks.files = [fileA, fileB];
      const keyA = getAuthFileSelectionKey(fileA);
      const keyB = getAuthFileSelectionKey(fileB);

      const { renderer, focusSpy, selectSpy } = await mountWithInlineSpies('table');

      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-trigger': keyA })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledTimes(1);

      for (const draft of ['1', '18']) {
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-priority-input': keyA })
            .props.onChange({ target: { value: draft } });
        });
      }
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledTimes(1);

      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await renderer.root
          .findByProps({ 'data-account-priority-input': keyA })
          .props.onBlur({ currentTarget: { value: '18' } });
      });
      expect(mocks.batchPatchFields).toHaveBeenCalledWith([getAuthFilePatchTarget(fileA)], {
        priority: 18,
      });

      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-trigger': keyB })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect(selectSpy).toHaveBeenCalledTimes(2);
      expect(focusSpy).toHaveBeenNthCalledWith(2, keyB);
      expect(selectSpy).toHaveBeenNthCalledWith(2, keyB);

      for (const draft of ['', '-', '-5']) {
        await act(async () => {
          renderer.root
            .findByProps({ 'data-account-priority-input': keyB })
            .props.onChange({ target: { value: draft } });
        });
      }
      expect(focusSpy).toHaveBeenCalledTimes(2);
      expect(selectSpy).toHaveBeenCalledTimes(2);

      mocks.batchPatchFields.mockClear();
      await act(async () => {
        await renderer.root
          .findByProps({ 'data-account-priority-input': keyB })
          .props.onBlur({ currentTarget: { value: '-5' } });
      });
      expect(mocks.batchPatchFields).toHaveBeenCalledWith([getAuthFilePatchTarget(fileB)], {
        priority: -5,
      });
    });

    it('rejects cleared empty priority on blur without extra focus/select and restores cleanly', async () => {
      const targetFile = {
        ...makeCodexFile('empty-prio.json', 'auth-empty-prio', 'emptyprio@example.com'),
        priority: 7,
      };
      mocks.files = [targetFile];
      const targetKey = getAuthFileSelectionKey(targetFile);
      const { renderer, focusSpy, selectSpy } = await mountWithInlineSpies('grid');

      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-trigger': targetKey })
          .props.onClick({ stopPropagation: vi.fn() });
      });
      await act(async () => {
        renderer.root
          .findByProps({ 'data-account-priority-input': targetKey })
          .props.onChange({ target: { value: '' } });
      });

      mocks.batchPatchFields.mockClear();
      mocks.showNotification.mockClear();
      await act(async () => {
        await renderer.root
          .findByProps({ 'data-account-priority-input': targetKey })
          .props.onBlur({ currentTarget: { value: '' } });
      });
      expect(mocks.batchPatchFields).not.toHaveBeenCalled();
      expect(mocks.showNotification).toHaveBeenCalledWith('accounts.priority_invalid', 'error');
      expect(renderer.root.findAllByProps({ 'data-account-priority-input': targetKey })).toHaveLength(
        0
      );
      expect(focusSpy).toHaveBeenCalledTimes(1);
      expect(selectSpy).toHaveBeenCalledTimes(1);
    });
  });
});
