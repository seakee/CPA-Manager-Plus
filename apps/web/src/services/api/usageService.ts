import axios from 'axios';
import type { UsagePayload } from '@/features/monitoring/hooks/useUsageData';
import type { QuotaModelScope } from '@/types';
import { normalizeApiBase } from '@/utils/connection';
import { isValidHeaderCredentialValue } from '@/utils/headerCredential';
import type { ModelPrice } from '@/utils/usage';

const USAGE_SERVICE_ERROR_CODES = new Set([
  'request_failed',
  'connection_env_managed',
  'retention_env_managed',
  'cpa_connection_already_bound',
  'cpa_connection_required',
  'cpa_connection_required_for_monitoring',
  'management_api_validation_failed',
  'management_api_config_failed',
  'cpa_usage_retention_invalid',
  'poll_interval_exceeds_retention',
  'invalid_time_zone',
  'enable_cpa_usage_statistics_failed',
  'setup_env_managed',
  'invalid_existing_management_key',
  'invalid_admin_key',
  'invalid_management_key',
  'usage_service_not_configured',
  'prices_required',
  'api_key_aliases_required',
  'api_key_alias_duplicate',
  'model_price_sync_failed',
  'model_price_structure_locked_by_usage_archive',
  'management_rejected',
  'target_moved',
  'external_management_key_rejected',
  'external_target_moved',
  'external_cpa_authority_unavailable',
  'method_not_allowed',
  'account_processing_policy_env_locked',
  'usage_import_session_invalid_request',
  'usage_import_session_not_found',
  'usage_import_session_conflict',
  'usage_import_session_file_mismatch',
  'usage_import_session_too_large',
  'usage_import_session_quota_exceeded',
  'usage_import_session_limit_exceeded',
  'usage_import_session_unavailable',
  'usage_archive_invalid_id',
  'usage_archive_invalid_request',
  'usage_archive_request_too_large',
  'usage_archive_no_events',
  'usage_archive_maintenance_locked',
  'usage_archive_invalid_state',
  'usage_archive_cancel_unsafe',
  'usage_archive_cancel_published',
  'usage_archive_cancel_cleanup_failed',
  'usage_archive_coverage_incomplete',
  'usage_archive_delete_unavailable',
  'usage_archive_not_found',
  'usage_archive_unavailable',
]);

export interface UsageServiceApiError extends Error {
  status?: number;
  code?: string;
  details?: unknown;
  data?: unknown;
}

export interface UsageServiceInfo {
  service?: string;
  mode?: string;
  startedAt?: number;
  configured?: boolean;
  adminReady?: boolean;
  projectInitialized?: boolean;
  setupRequired?: boolean;
  migrationStatus?: string;
  dataKeyReady?: boolean;
  hasHistoricalData?: boolean;
}

export interface UsageServiceCollectorStatus {
  collector?: string;
  upstream?: string;
  mode?: string;
  transport?: string;
  queue?: string;
  lastConsumedAt?: number;
  lastInsertedAt?: number;
  totalInserted?: number;
  totalSkipped?: number;
  deadLetters?: number;
  lastError?: string;
}

export interface UsageServiceCheckpointStatus {
  mode?: string;
  busy?: number;
  logFrames?: number;
  checkpointedFrames?: number;
  executedAtMs?: number;
  durationMs?: number;
  lastTruncateAttemptAtMs?: number;
  error?: string;
}

export interface UsageServiceDatabaseStatus {
  databaseBytes?: number;
  walBytes?: number;
  shmBytes?: number;
  totalBytes?: number;
  journalSizeLimitBytes?: number;
  checkpoint?: UsageServiceCheckpointStatus;
}

export type UsageServiceDatabaseMaintenanceReason =
  | 'deferred_indexes'
  | 'offline_derived_cleanup'
  | 'offline_quota_snapshot_migration'
  | 'legacy_index_replacement'
  | string;

export interface UsageServiceDatabaseMaintenanceStatus {
  required: boolean;
  performanceDegraded: boolean;
  deferredIndexes: number;
  offlineJobs: number;
  reasons: UsageServiceDatabaseMaintenanceReason[];
  command?: string;
}

export interface UsageServiceDataMigrationStatus {
  name: string;
  status: string;
  lastEventId: number;
  targetEventId: number;
  processedRows: number;
  changedRows: number;
  appliedRows: number;
  startedAtMs?: number;
  updatedAtMs?: number;
  finishedAtMs?: number;
}

export interface UsageServiceStatus {
  service?: string;
  dbPath?: string;
  events?: number;
  deadLetters?: number;
  collector?: UsageServiceCollectorStatus;
  database?: UsageServiceDatabaseStatus;
  databaseMaintenance?: UsageServiceDatabaseMaintenanceStatus;
  dataMigration?: UsageServiceDataMigrationStatus;
}

export type UsageServiceStatusScope = 'database-maintenance';

export interface AccountPolicyCapability {
  enabled: boolean;
  configured?: boolean;
  source?: string;
  locked?: boolean;
  envKey: string;
  configFileKey: string;
  dependsOn?: string;
}

export interface AccountProcessingPolicy {
  source: string;
  updatedAtMs?: number;
  codexQuotaCooldown: AccountPolicyCapability;
  authIssueQueue: AccountPolicyCapability;
  authIssueAutoDisable: AccountPolicyCapability;
}

export interface AccountProcessingPolicyPatch {
  codexQuotaCooldownEnabled?: boolean;
  authIssueQueueEnabled?: boolean;
  authIssueAutoDisableEnabled?: boolean;
}

export interface QuotaCooldownInfo {
  cooldownId?: number;
  updatedAtMs?: number;
  authFileName: string;
  authIndex?: string;
  accountSnapshot?: string;
  provider?: string;
  owner?: string;
  reasonCode?: string;
  windowKind?: 'five_hour' | 'weekly' | 'monthly' | 'rolling_24h' | 'unknown' | string;
  recoverAtMs: number;
  disabledAtMs?: number;
  createdAtMs?: number;
  evidence?: ProviderUsageMetadata;
}

export interface QuotaCooldownsResponse {
  items: QuotaCooldownInfo[];
}

export interface QuotaCooldownRecoveryRequest {
  cooldownId: number;
  updatedAtMs: number;
  authFileName: string;
  authIndex: string;
  provider: 'codex';
}

export interface QuotaCooldownRecoveryResponse {
  recovered: boolean;
}

export interface UsageServiceSetupRequest {
  cpaBaseUrl: string;
  cpaManagementKey: string;
  managementKey?: string;
  collectorMode?: string;
  queue?: string;
  popSide?: string;
  batchSize?: number;
  pollIntervalMs?: number;
  queryLimit?: number;
  tlsSkipVerify?: boolean;
  ensureUsageStatisticsEnabled?: boolean;
  requestMonitoringEnabled?: boolean;
}

export interface ManagerCPAConnectionConfig {
  cpaBaseUrl: string;
  managementKeyConfigured?: boolean;
  /** Write-only. Responses never include the saved CPA Management Key. */
  managementKey?: string;
}

export interface ManagerCollectorConfig {
  enabled?: boolean;
  collectorMode: string;
  queue: string;
  popSide: string;
  batchSize: number;
  pollIntervalMs: number;
  queryLimit: number;
  tlsSkipVerify?: boolean;
}

export interface ManagerExternalUsageServiceConfig {
  enabled: boolean;
  serviceBase: string;
}
export interface ManagerRetentionConfig {
  enabled?: boolean;
  retentionDays: number;
  envLocked?: boolean;
  enabledEnvLocked?: boolean;
  retentionDaysEnvLocked?: boolean;
}


export type ManagerCodexInspectionScheduleMode = 'interval' | 'time_points';
export type ManagerCodexInspectionAutoActionMode = 'none' | 'enable' | 'disable' | 'delete';

export interface ManagerCodexInspectionScheduleConfig {
  mode?: ManagerCodexInspectionScheduleMode | string;
  timePoints?: string[];
  intervalMinutes?: number;
  timeZone?: string;
}

export interface ManagerCodexInspectionConfig {
  enabled?: boolean;
  schedule?: ManagerCodexInspectionScheduleConfig;
  targetTypes?: string[];
  targetType?: string;
  workers?: number;
  deleteWorkers?: number;
  timeout?: number;
  retries?: number;
  userAgent?: string;
  xaiInferenceUserAgent?: string;
  xaiInferenceEnabled?: boolean;
  xaiInferenceModel?: string;
  xaiInferencePrompt?: string;
  usedPercentThreshold?: number;
  sampleSize?: number;
  autoActionMode?: ManagerCodexInspectionAutoActionMode | string;
  autoRecoverEnabled?: boolean;
}

export interface ManagerConfig {
  cpaConnection: ManagerCPAConnectionConfig;
  collector: ManagerCollectorConfig;
  codexInspection?: ManagerCodexInspectionConfig;
  externalUsageService: ManagerExternalUsageServiceConfig;
  retention?: ManagerRetentionConfig;
  updatedAtMs?: number;
}

export interface CPAUsageConfig {
  usageStatisticsEnabled: boolean;
  redisUsageQueueRetentionSeconds: number;
  retentionSourceDefault?: boolean;
}

export interface ManagerConfigResponse {
  config: ManagerConfig;
  source?: 'env' | 'db' | '';
  cpaUsage?: CPAUsageConfig;
}
export interface UsageArchivePreview {
  cutoff_timestamp_ms: number;
  target_event_id: number;
  event_count: number;
  estimated_bytes: number;
  min_timestamp_ms?: number;
  max_timestamp_ms?: number;
}

export interface UsageArchiveProgressSummary {
  phase: string;
  current: number;
  total: number;
  unit?: string;
  updated_at_ms?: number;
}

export interface UsageArchiveRunSummary {
  id: string;
  mode: string;
  status: string;
  resume_status?: string;
  requested_stage?: string;
  progress?: UsageArchiveProgressSummary;
  cutoff_timestamp_ms: number;
  target_event_id: number;
  event_count: number;
  estimated_bytes: number;
  last_archived_event_id: number;
  archived_event_count: number;
  archived_uncompressed_bytes: number;
  archived_compressed_bytes: number;
  last_deleted_event_id: number;
  deleted_event_count: number;
  created_at_ms: number;
  updated_at_ms: number;
  started_at_ms?: number;
  archived_at_ms?: number;
  verified_at_ms?: number;
  delete_started_at_ms?: number;
  completed_at_ms?: number;
  has_error: boolean;
}

export interface UsageArchiveSegmentSummary {
  run_id: string;
  sequence: number;
  status: string;
  first_event_id: number;
  last_event_id: number;
  min_timestamp_ms: number;
  max_timestamp_ms: number;
  event_count: number;
  uncompressed_bytes: number;
  compressed_bytes: number;
  created_at_ms: number;
  verified_at_ms?: number;
}

export interface UsageArchiveStatusSummary {
  run: UsageArchiveRunSummary;
  segments: UsageArchiveSegmentSummary[];
}

export interface UsageArchiveList {
  runs: UsageArchiveRunSummary[];
  total: number;
  status_counts?: Record<string, number>;
  next_cursor?: string;
}

export interface UsageMaintenanceLock {
  run_id: string;
  operation: string;
  acquired_at_ms: number;
  updated_at_ms: number;
}

export interface UsageMaintenanceStorage {
  page_size: number;
  page_count: number;
  freelist_count: number;
  reclaimable_bytes: number;
  database_bytes: number;
  wal_bytes: number;
  shm_bytes: number;
  total_bytes: number;
}

export interface UsageMaintenanceCoverage {
  status: string;
  watermark_event_id: number;
  target_event_id: number;
  complete: boolean;
}

export interface UsageMaintenanceStatus {
  raw_event_count: number;
  raw_min_timestamp_ms: number;
  raw_max_timestamp_ms: number;
  raw_archived_event_count: number;
  raw_deleted_event_count: number;
  active_run?: UsageArchiveRunSummary;
  active_lock?: UsageMaintenanceLock;
  migration?: {
    name: string;
    status: string;
    last_event_id: number;
    target_event_id: number;
    processed_rows: number;
    changed_rows: number;
    updated_at_ms: number;
  };
  hourly_aggregate?: {
    name: string;
    schema_version: number;
    status: string;
    coverage_event_id: number;
    target_event_id: number;
    updated_at_ms: number;
  };
  readiness: {
    migration_ready: boolean;
    hourly_aggregate_ready: boolean;
    archive_delete_enabled: boolean;
  };
  migration_coverage?: UsageMaintenanceCoverage;
  hourly_aggregate_coverage?: UsageMaintenanceCoverage;
  storage?: UsageMaintenanceStorage;
  compact_requires_stopped_server: boolean;
}


export interface CodexInspectionRun {
  id: number;
  triggerType: string;
  triggerKey?: string;
  status: string;
  startedAtMs: number;
  finishedAtMs?: number;
  totalFiles: number;
  probeSetCount: number;
  sampledCount: number;
  disabledCount: number;
  enabledCount: number;
  deleteCount: number;
  disableCount: number;
  enableCount: number;
  reauthCount: number;
  keepCount: number;
  error?: string;
  settings?: ManagerCodexInspectionConfig;
  createdAtMs: number;
  updatedAtMs: number;
  active?: boolean;
  cancellable?: boolean;
}

export interface CodexInspectionQuotaWindow {
  id: string;
  labelKey: string;
  labelParams?: Record<string, string | number>;
  usedPercent?: number | null;
  resetLabel?: string;
  resetAtMs?: number | null;
  resetAccuracy?: 'exact' | 'derived' | 'estimated' | 'unknown';
  limitWindowSeconds?: number | null;
  modelScope?: QuotaModelScope;
  providerWindowAliases?: string[];
}

export interface CodexInspectionResult {
  id: number;
  runId: number;
  accountKey: string;
  fileName: string;
  displayAccount: string;
  runtimeId?: string;
  accountSnapshot?: string;
  authIndex?: string;
  accountId?: string;
  provider: string;
  disabled: boolean;
  status?: string;
  state?: string;
  action: string;
  actionReason: string;
  actionStatus?: string;
  executedAction?: string;
  actionError?: string;
  statusCode?: number;
  usedPercent?: number;
  isQuota: boolean;
  autoRecoverEligible?: boolean;
  error?: string;
  planType?: string | null;
  quotaWindows?: CodexInspectionQuotaWindow[];
  quotaInventoryObserved?: boolean;
  errorKind?: string;
  errorDetail?: string;
  createdAtMs: number;
}

export interface CodexInspectionLog {
  id: number;
  runId: number;
  level: string;
  message: string;
  detail?: unknown;
  createdAtMs: number;
}

export interface CodexInspectionRunsResponse {
  items: CodexInspectionRun[];
}

export interface CodexInspectionRunDetail {
  run: CodexInspectionRun;
  results: CodexInspectionResult[];
  logs: CodexInspectionLog[];
}

export interface CodexInspectionActionOutcome {
  resultId?: number;
  accountKey?: string;
  fileName: string;
  displayAccount: string;
  action: string;
  status: string;
  success: boolean;
  error?: string;
}

export interface CodexInspectionActionsResponse {
  outcomes: CodexInspectionActionOutcome[];
  detail: CodexInspectionRunDetail;
}

export interface CodexInspectionActionOverride {
  resultId: number;
  action: 'delete';
}

export interface ModelPricesResponse {
  prices: Record<string, ModelPrice>;
}

export interface ModelPriceUsageStat {
  model: string;
  calls: number;
  requested_calls: number;
  resolved_calls: number;
}

export interface ModelPriceUsageSummaryResponse {
  sampled_events: number;
  total_events: number;
  truncated: boolean;
  models: ModelPriceUsageStat[];
}

export interface ModelPriceSyncCandidate {
  sourceModelId: string;
  score: number;
  reason: string;
  price: ModelPrice;
}

export interface ModelPriceSyncCandidateSet {
  model: string;
  candidates: ModelPriceSyncCandidate[];
}

export interface ModelPriceSyncSourceResult {
  source: string;
  models: number;
  skipped: number;
  error?: string;
}

export interface ModelPriceSyncOptions {
  includeRuntimeModels?: boolean;
}

export interface ModelPriceSyncRequest {
  models?: string[];
  includeRuntimeModels?: boolean;
}

export interface ModelPriceRuntimeModelsResponse {
  models: string[];
  unpricedModels: string[];
  count: number;
  unpricedCount: number;
}

export interface ModelPriceSyncResponse extends ModelPricesResponse {
  source?: string;
  sources?: string[];
  imported: number;
  skipped: number;
  matched?: Record<string, ModelPrice>;
  candidates?: ModelPriceSyncCandidateSet[];
  unmatched?: string[];
  preserved?: string[];
  proxyUsed?: boolean;
  sourceResults?: ModelPriceSyncSourceResult[];
  runtimeModelCount?: number;
  runtimeModelDiscoveryError?: string;
}

export interface ApiKeyAlias {
  apiKeyHash: string;
  alias: string;
  updatedAtMs?: number;
  apiKeyId?: string;
  maskedPreview?: string;
  origin?: string;
  lifecycle?: string;
}

export interface ApiKeyAliasesResponse {
  items: ApiKeyAlias[];
}

export type AccountActionType = 'delete' | 'reauth' | 'review' | string;
export type AccountActionStatus = 'pending' | 'ignored' | 'resolved' | 'deleted' | string;

export interface AccountActionCandidate {
  id: number;
  actionType: AccountActionType;
  status: AccountActionStatus;
  provider?: string;
  authFileName: string;
  authIndex?: string;
  accountSnapshot?: string;
  accountIdSnapshot?: string;
  authLabel?: string;
  reasonCode?: string;
  reason: string;
  autoDisableEligible?: boolean;
  autoDisabledAtMs?: number;
  evidence?: unknown;
  lastError?: string;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
  hitCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AccountActionCandidatesResponse {
  items: AccountActionCandidate[];
  pendingCount: number;
}

export interface AccountActionCandidateResponse {
  item: AccountActionCandidate;
}

export interface UsageImportResponse {
  format?: string;
  added: number;
  skipped: number;
  total: number;
  failed: number;
  unsupported?: number;
  warnings?: string[];
}

export type UsageImportSessionStatus =
  | 'uploading'
  | 'ready'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UsageImportSession {
  id: string;
  filename: string;
  status: UsageImportSessionStatus;
  size_bytes: number;
  received_bytes: number;
  chunk_size_bytes: number;
  created_at_ms: number;
  updated_at_ms: number;
  expires_at_ms: number;
  retryable?: boolean;
  error?: string;
  result?: UsageImportResponse;
}

export interface UsageImportSessionListOptions {
  status?: UsageImportSessionStatus;
  limit?: number;
  cursor?: string;
}

export interface UsageImportSessionList {
  sessions: UsageImportSession[];
  total: number;
  status_counts?: Partial<Record<UsageImportSessionStatus, number>>;
  next_cursor?: string;
  active_sessions: number;
  max_sessions: number;
  chunk_size_bytes: number;
  disk_quota_bytes: number;
  ttl_seconds: number;
}

export interface UsageExportResponse {
  blob: Blob;
  filename: string;
}

export interface DashboardSummaryWindow {
  today_start_ms: number;
  now_ms: number;
  rolling_30m_start_ms: number;
}

export interface DashboardTodaySummary {
  total_calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  total_cost: number;
  average_latency_ms: number | null;
  zero_token_calls: number;
}

export interface DashboardRollingSummary {
  rpm: number;
  tpm: number;
  total_calls: number;
  total_tokens: number;
}

export interface DashboardTopModel {
  model: string;
  calls: number;
  tokens: number;
  cost: number;
  success_rate: number;
}

export interface DashboardTrafficPoint {
  bucket_ms: number;
  calls: number;
  tokens: number;
  success: number;
  failure: number;
  calls_share: number;
  tokens_share: number;
  failure_rate: number;
}

export interface DashboardHourlyActivityPoint {
  hour_index: number;
  bucket_ms: number;
  calls: number;
  tokens: number;
  intensity: number;
}

export interface DashboardTodayRequestHealthTimelinePoint {
  bucket_ms: number;
  calls: number;
  tokens: number;
  success: number;
  failure: number;
  success_rate: number;
  failure_rate: number;
  tone: 'future' | 'empty' | 'good' | 'warn' | 'bad' | string;
  intensity: number;
  future: boolean;
}

export interface DashboardTodayRequestHealthTimeline {
  from_ms: number;
  to_ms: number;
  bucket_ms: number;
  success_calls: number;
  failure_calls: number;
  total_calls: number;
  success_rate: number;
  points: DashboardTodayRequestHealthTimelinePoint[];
}

export interface DashboardTokenMixSegment {
  key: 'input' | 'output' | 'reasoning' | 'cached' | 'cache_read' | 'cache_creation' | string;
  tokens: number;
  share: number;
}

export interface DashboardModelCostRank {
  model: string;
  calls: number;
  tokens: number;
  cost: number;
  success_rate: number;
  cost_share: number;
}

export interface DashboardChannelHealth {
  auth_index: string;
  auth_label?: string;
  account?: string;
  channel?: string;
  source?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  calls: number;
  failures: number;
  failure_rate: number;
  success_rate: number;
  tokens: number;
  cost: number;
  average_latency_ms: number | null;
  tone: 'good' | 'warn' | 'bad' | string;
}

export interface DashboardFailureSource {
  source_hash: string;
  auth_index: string;
  auth_label?: string;
  account?: string;
  channel?: string;
  source?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  calls: number;
  failures: number;
  failure_rate: number;
  last_seen_ms: number;
  average_latency_ms: number | null;
  tone: 'good' | 'warn' | 'bad' | string;
}

export interface DashboardRecentFailure {
  timestamp_ms: number;
  model: string;
  api_key_hash: string;
  source_hash: string;
  auth_index: string;
  auth_label?: string;
  account?: string;
  channel?: string;
  api_key_alias?: string;
  api_key_masked?: string;
  api_key_origin?: string;
  source?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  endpoint: string;
  duration_ms: number | null;
  fail_status_code?: number | null;
  fail_summary?: string;
  response_metadata?: ResponseHeaderMetadata;
  header_quota_recover_at_ms?: number | null;
  header_quota_used_percent?: number | null;
  header_quota_plan_type?: string;
  header_error_kind?: string;
  header_error_code?: string;
  header_trace_id?: string;
}

export interface DashboardSummaryResponse {
  generated_at_ms: number;
  window: DashboardSummaryWindow;
  today: DashboardTodaySummary;
  rolling_30m: DashboardRollingSummary;
  top_models_today: DashboardTopModel[];
  model_cost_rank?: DashboardModelCostRank[];
  traffic_timeline?: DashboardTrafficPoint[];
  hourly_activity?: DashboardHourlyActivityPoint[];
  today_request_health_timeline?: DashboardTodayRequestHealthTimeline;
  token_mix?: DashboardTokenMixSegment[];
  channel_health?: DashboardChannelHealth[];
  failure_sources?: DashboardFailureSource[];
  recent_failures: DashboardRecentFailure[];
}

export interface DashboardSummaryParams {
  todayStartMs: number;
  nowMs?: number;
  topModels?: number;
  recentFailures?: number;
}

export interface MonitoringAnalyticsFilters {
  models?: string[];
  providers?: string[];
  accounts?: string[];
  credential_ids?: string[];
  auth_files?: string[];
  auth_indices?: string[];
  api_key_hashes?: string[];
  source_hashes?: string[];
  project_ids?: string[];
  request_types?: string[];
  header_error_kinds?: string[];
  header_error_codes?: string[];
  header_quota_plans?: string[];
  header_trace_ids?: string[];
  include_failed?: boolean;
  failed_only?: boolean;
  min_latency_ms?: number;
  cache_status?: string;
}

export interface MonitoringAnalyticsEventsPageRequest {
  limit?: number;
  before_ms?: number | null;
  before_id?: number | null;
}

export interface MonitoringAnalyticsDrilldownPreviewRequest {
  from_ms: number;
  to_ms: number;
  limit?: number;
}

export interface MonitoringAnalyticsInclude {
  summary?: boolean;
  summary_profile?: 'full' | 'compact';
  summary_percentiles?: boolean;
  summary_comparison?: boolean;
  timeline?: boolean;
  hourly_distribution?: boolean;
  model_share?: boolean;
  channel_share?: boolean;
  model_stats?: boolean;
  failure_sources?: boolean;
  account_stats?: boolean;
  credential_stats?: boolean;
  credential_timeline?: boolean;
  api_key_timeline?: boolean;
  api_key_stats?: boolean;
  filter_options?: boolean;
  filter_selectors?: boolean;
  heatmap?: boolean;
  anomaly_points?: boolean;
  task_buckets?: boolean;
  recent_failures?: number;
  events_page?: MonitoringAnalyticsEventsPageRequest;
  drilldown_preview?: MonitoringAnalyticsDrilldownPreviewRequest;
  granularity?: 'hour' | 'day' | string;
}

export interface MonitoringAnalyticsRequest {
  from_ms: number;
  to_ms: number;
  now_ms?: number;
  time_zone?: string;
  search_query?: string;
  search_api_key_hash?: string;
  filters?: MonitoringAnalyticsFilters;
  include?: MonitoringAnalyticsInclude;
}

export interface MonitoringAccountHistoryTarget {
  row_key: string;
  account_key?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_file_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  auth_index?: string;
  source?: string;
}

export interface MonitoringAccountHistoryRequest {
  accounts: MonitoringAccountHistoryTarget[];
  catch_up?: boolean;
}

export interface MonitoringAccountHistoryCheckpoint {
  last_event_id: number;
  latest_id: number;
  pending: boolean;
  processed: number;
}

export interface MonitoringAccountLatestRequest {
  timestamp_ms: number;
  failed: boolean;
  fail_status_code?: number | null;
  fail_summary?: string;
  header_error_kind?: string;
  header_error_code?: string;
  header_trace_id?: string;
}

export interface MonitoringAccountRecentBucket {
  time: string;
  bucket_start_ms?: number;
  success: number;
  failed: number;
}

export interface MonitoringAccountHistoryItem {
  row_key: string;
  account_key: string;
  generated_at_ms?: number;
  matched: boolean;
  total_requests: number;
  success_calls: number;
  failure_calls: number;
  total_tokens: number;
  total_cost: number | null;
  success_rate: number | null;
  first_seen_ms: number | null;
  last_seen_ms: number | null;
  latest_request?: MonitoringAccountLatestRequest | null;
  recent_requests?: MonitoringAccountLatestRequest[];
  recent_buckets?: MonitoringAccountRecentBucket[];
  sync_status: 'ready' | 'pending' | 'empty' | string;
}

export interface MonitoringAccountHistoryResponse {
  generated_at_ms: number;
  checkpoint: MonitoringAccountHistoryCheckpoint;
  items: MonitoringAccountHistoryItem[];
}

export interface MonitoringAccountWindowUsageTarget {
  request_key?: string;
  row_key: string;
  window_key?: string;
  provider_window_id?: string;
  period?: 'current' | 'previous' | 'previous_equal_range';
  from_ms: number;
  to_ms: number;
  model_scope?: MonitoringAccountWindowModelScope;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_file_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  auth_index?: string;
  source?: string;
}

export interface MonitoringAccountWindowModelScope {
  kind: 'all' | 'family' | 'models' | 'product' | 'feature';
  key?: string;
  models?: string[];
  complete?: boolean;
}

export interface MonitoringAccountWindowUsageRequest {
  windows: MonitoringAccountWindowUsageTarget[];
}

export interface MonitoringAccountWindowUsageItem {
  request_key?: string;
  row_key: string;
  window_key?: string;
  provider_window_id?: string;
  period?: 'current' | 'previous' | 'previous_equal_range';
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
  sync_status: 'ready' | 'empty' | string;
  scope_match_status?: 'complete' | 'partial' | 'unmatched' | string;
  unmatched_requests?: number;
}

export interface MonitoringAccountWindowUsageResponse {
  generated_at_ms: number;
  items: MonitoringAccountWindowUsageItem[];
}

export type AccountQuotaSnapshotWindowMode =
  | 'fixed'
  | 'calendar'
  | 'rolling'
  | 'non_window'
  | 'unknown';
export type AccountQuotaSnapshotSource =
  | 'api_query'
  | 'response_header'
  | 'response_body'
  | 'inspection';
export type AccountQuotaSnapshotBoundaryAccuracy = 'exact' | 'derived' | 'estimated' | 'unknown';
export type AccountQuotaSnapshotInventoryMode = 'complete' | 'partial' | 'delta';

export interface AccountQuotaSnapshotTarget {
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_file_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  auth_index?: string;
  source?: string;
}

export interface AccountQuotaSnapshotResetCredit {
  id: string;
  expires_at_ms: number;
}

export interface AccountQuotaSnapshotObservationInput {
  source: AccountQuotaSnapshotSource;
  source_observation_id?: string;
  observed_at_ms?: number;
  inventory_scope_key: string;
  inventory_mode: AccountQuotaSnapshotInventoryMode;
}

export interface AccountQuotaSnapshotRemovedWindowInput {
  provider_window_id: string;
  window_kind?: string;
  model_scope_kind?: MonitoringAccountWindowModelScope['kind'];
  model_scope_key?: string;
  model_ids?: string[];
}

export interface AccountQuotaSnapshotWindowInput {
  provider_window_id: string;
  provider_window_aliases?: string[];
  window_kind: string;
  window_mode: AccountQuotaSnapshotWindowMode;
  model_scope_kind: MonitoringAccountWindowModelScope['kind'];
  model_scope_key?: string;
  model_ids?: string[];
  source: AccountQuotaSnapshotSource;
  source_observation_id?: string;
  observed_at_ms: number;
  boundary_accuracy: AccountQuotaSnapshotBoundaryAccuracy;
  cycle_start_ms?: number;
  cycle_end_ms?: number;
  duration_seconds?: number;
  used_percent?: number;
  remaining_percent?: number;
  used_value?: number;
  limit_value?: number;
  quota_unit?: string;
  reset_credits_available?: number;
  reset_credits?: AccountQuotaSnapshotResetCredit[];
  plan_type?: string;
  relationship_kind?: string;
  container_provider_window_id?: string;
}

export interface AccountQuotaSnapshotWriteEntry {
  row_key?: string;
  provider: string;
  account: AccountQuotaSnapshotTarget;
  observation?: AccountQuotaSnapshotObservationInput;
  windows: AccountQuotaSnapshotWindowInput[];
  removed_windows?: AccountQuotaSnapshotRemovedWindowInput[];
}

export interface AccountQuotaSnapshotWriteResponse {
  observed_at_ms: number;
  items: Array<{
    row_key?: string;
    account_key: string;
    provider: string;
    inserted_count: number;
  }>;
}

export interface AccountQuotaSnapshotCycle {
  id: number;
  activation_id: number;
  state: string;
  scheduled_start_ms?: number;
  scheduled_end_ms?: number;
  actual_start_ms: number;
  actual_end_ms?: number;
  duration_seconds?: number;
  boundary_accuracy: AccountQuotaSnapshotBoundaryAccuracy;
  end_reason?: string;
  parent_cycle_id?: number;
  forecast_eligible: boolean;
}

export interface AccountQuotaSnapshotWindow extends AccountQuotaSnapshotWindowInput {
  stale: boolean;
  field_sources?: Record<string, { source: AccountQuotaSnapshotSource; observed_at_ms: number }>;
  logical_window_id?: number;
  activation_generation?: number;
  availability?: string;
  first_seen_at_ms?: number;
  last_seen_at_ms?: number;
  missing_since_ms?: number;
  deactivated_at_ms?: number;
  current_cycle?: AccountQuotaSnapshotCycle;
  previous_cycle?: AccountQuotaSnapshotCycle;
}

export interface AccountQuotaSnapshotQueryAccount {
  row_key: string;
  provider: string;
  account: AccountQuotaSnapshotTarget;
}

export interface AccountQuotaSnapshotQueryResponse {
  generated_at_ms: number;
  items: Array<{
    row_key: string;
    account_key: string;
    provider: string;
    windows: AccountQuotaSnapshotWindow[];
  }>;
}

export interface MonitoringAnalyticsSummary {
  total_calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cache_hit_rate?: number;
  reasoning_tokens: number;
  total_tokens: number;
  total_cost: number;
  average_cost_per_call?: number;
  average_latency_ms: number | null;
  p95_latency_ms?: number | null;
  p95_ttft_ms?: number | null;
  zero_token_calls: number;
  rpm_30m: number;
  tpm_30m: number;
  avg_daily_requests: number;
  avg_daily_tokens: number;
  approx_tasks: number;
  approx_task_failures: number;
  approx_task_success_rate: number;
  zero_token_models: string[];
}

export interface MonitoringAnalyticsSummaryComparison {
  from_ms: number;
  to_ms: number;
  total_calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  total_tokens: number;
  total_cost: number;
}

export interface MonitoringAnalyticsTimelinePoint {
  bucket_ms: number;
  bucket_end_ms?: number;
  label: string;
  calls: number;
  tokens: number;
  success: number;
  failure: number;
  input_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  cache_hit_rate?: number;
  reasoning_tokens?: number;
  total_tokens?: number;
  cost?: number;
  average_latency_ms?: number | null;
  p95_latency_ms?: number | null;
  p95_ttft_ms?: number | null;
  success_rate?: number;
  failure_rate?: number;
}

export interface MonitoringAnalyticsHourlyPoint {
  hour: number;
  calls: number;
  tokens: number;
}

export interface MonitoringAnalyticsHeatmapContributor {
  key: string;
  label?: string;
  calls: number;
  success: number;
  failure: number;
  tokens: number;
  cost: number;
  failure_rate: number;
  share: number;
}

export interface MonitoringAnalyticsHeatmapPoint {
  weekday: number;
  hour: number;
  calls: number;
  success: number;
  failure: number;
  tokens: number;
  cost: number;
  failure_rate: number;
  model_contributors?: MonitoringAnalyticsHeatmapContributor[];
  api_key_contributors?: MonitoringAnalyticsHeatmapContributor[];
  provider_contributors?: MonitoringAnalyticsHeatmapContributor[];
}

export type MonitoringAnalyticsAnomalySeverity = 'low' | 'medium' | 'high' | string;

export interface MonitoringAnalyticsAnomalyPoint {
  bucket_ms: number;
  bucket_end_ms: number;
  label: string;
  severity: MonitoringAnalyticsAnomalySeverity;
  metric_keys: string[];
  calls: number;
  total_tokens: number;
  cost: number;
  failure_rate: number;
  request_change: number;
  cost_change: number;
  tokens_per_request_change: number;
  cache_hit_rate_change: number;
  failure_rate_change: number;
  latency_p95_change: number;
}

export interface MonitoringAnalyticsModelShareRow {
  model: string;
  calls: number;
  tokens: number;
  cost: number;
}

export interface MonitoringAnalyticsModelStat {
  model: string;
  calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cache_hit_tokens?: number;
  cache_hit_input_tokens?: number;
  cache_hit_rate?: number;
  total_tokens: number;
  cost: number;
}

export interface MonitoringAnalyticsChannelShareRow {
  auth_index: string;
  source?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  calls: number;
  success: number;
  failure: number;
  tokens: number;
  cost: number;
  average_latency_ms: number | null;
}

export interface MonitoringAnalyticsFailureSourceRow {
  source?: string;
  source_hash: string;
  auth_index: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  calls: number;
  failure: number;
  last_seen_ms: number;
  average_latency_ms: number | null;
}

export interface MonitoringAnalyticsAccountModelStatRow {
  model: string;
  calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cache_hit_tokens?: number;
  cache_hit_input_tokens?: number;
  cache_hit_rate?: number;
  total_tokens: number;
  cost: number;
  last_seen_ms: number;
}

export interface MonitoringAnalyticsAccountStatRow {
  id: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_indices?: string[];
  sources?: string[];
  source_hashes?: string[];
  calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  total_tokens: number;
  cost: number;
  average_latency_ms: number | null;
  last_seen_ms: number;
  models?: MonitoringAnalyticsAccountModelStatRow[];
}

export interface MonitoringAnalyticsCredentialStatRow {
  id: string;
  auth_file_snapshot?: string;
  auth_index?: string;
  source?: string;
  source_hash?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  total_tokens: number;
  cost: number;
  average_latency_ms: number | null;
  last_seen_ms: number;
  models?: MonitoringAnalyticsAccountModelStatRow[];
}

export interface MonitoringAnalyticsCredentialTimelinePoint {
  id: string;
  label?: string;
  auth_file_snapshot?: string;
  auth_index?: string;
  source?: string;
  source_hash?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  bucket_ms: number;
  bucket_label?: string;
  calls: number;
  tokens: number;
  success: number;
  failure: number;
  input_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  reasoning_tokens?: number;
  total_tokens?: number;
  cost?: number;
  average_latency_ms?: number | null;
  success_rate?: number;
  failure_rate?: number;
}

export interface MonitoringAnalyticsApiKeyTimelinePoint {
  api_key_hash: string;
  bucket_ms: number;
  bucket_label?: string;
  calls: number;
  tokens: number;
  success: number;
  failure: number;
  input_tokens?: number;
  output_tokens?: number;
  cached_tokens?: number;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  reasoning_tokens?: number;
  total_tokens?: number;
  cost?: number;
  average_latency_ms?: number | null;
  success_rate?: number;
  failure_rate?: number;
}

export interface MonitoringAnalyticsApiKeyStatRow {
  id: string;
  api_key_hash: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_indices?: string[];
  sources?: string[];
  source_hashes?: string[];
  calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  total_tokens: number;
  cost: number;
  average_latency_ms: number | null;
  last_seen_ms: number;
  models?: MonitoringAnalyticsAccountModelStatRow[];
  contexts?: MonitoringAnalyticsApiKeyContextRow[];
}

export interface MonitoringAnalyticsApiKeyContextRow {
  id: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_index?: string;
  source?: string;
  source_hash?: string;
  calls: number;
  success_calls: number;
  failure_calls: number;
  success_rate: number;
  failure_rate: number;
  total_tokens: number;
  cost: number;
  average_latency_ms?: number | null;
  last_seen_ms: number;
}

export interface MonitoringAnalyticsFilterOptions {
  account_stats?: MonitoringAnalyticsAccountStatRow[];
  api_key_stats?: MonitoringAnalyticsApiKeyStatRow[];
  channel_share?: MonitoringAnalyticsChannelShareRow[];
  model_stats?: MonitoringAnalyticsModelStat[];
  models?: string[];
  api_key_hashes?: string[];
  providers?: string[];
  auth_files?: string[];
  accounts?: string[];
  account_count?: number;
  api_key_count?: number;
  project_ids?: string[];
  request_types?: string[];
  header_error_kinds?: string[];
  header_error_codes?: string[];
  header_quota_plans?: string[];
  header_trace_ids?: string[];
}

export interface MonitoringAnalyticsTaskBucketRow {
  bucket_key: string;
  total: number;
  success: number;
  failure: number;
  first_ms: number;
  last_ms: number;
  source: string;
  source_hash: string;
  auth_index: string;
  models: string[];
  endpoints: string[];
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  total_tokens: number;
  average_latency_ms: number | null;
  max_latency_ms: number | null;
}

export interface ResponseHeaderQuotaWindow {
  used_percent?: number;
  reset_at_ms?: number;
  reset_after_seconds?: number;
  window_minutes?: number;
}

export interface ResponseHeaderQuotaMetadata {
  plan_type?: string;
  active_limit?: string;
  rate_limit_reached_type?: string;
  summary_window_kind?: string;
  summary_window_source?: string;
  reached_window_kind?: string;
  reached_window_source?: string;
  credits_balance?: string;
  credits_has_credits?: boolean;
  credits_unlimited?: boolean;
  primary_over_secondary_limit_percent?: number;
  primary?: ResponseHeaderQuotaWindow;
  secondary?: ResponseHeaderQuotaWindow;
  recover_at_ms?: number;
  used_percent?: number;
}

export interface ResponseHeaderErrorMetadata {
  kind?: string;
  code?: string;
  authorization_error?: string;
  ide_error_code?: string;
  ide_root_error_code?: string;
  retry_after_seconds?: number;
  retry_after_recover_at_ms?: number;
  rate_limit_bypass?: string;
  should_retry?: boolean;
}

export interface ResponseHeaderTraceMetadata {
  primary_trace_id?: string;
  openai_request_id?: string;
  request_id?: string;
  oneapi_request_id?: string;
  cf_ray?: string;
  eagle_id?: string;
  cloud_ai_companion_trace_id?: string;
  client_request_id?: string;
  zeabur_request_id?: string;
  traceparent?: string;
}

export interface ResponseHeaderRoutingMetadata {
  openai_proxy_wasm?: string;
  models_etag?: string;
  new_api_version?: string;
  server?: string;
  via?: string;
  cf_cache_status?: string;
  site_cache_status?: string;
  served_by?: string;
  mife_upstream_status?: string;
}

export interface ResponseHeaderResponseMetadata {
  content_type?: string;
  content_length?: number;
  content_disposition?: string;
  server_timing?: string;
}

export interface ResponseHeaderProviderMetadata {
  antigravity_trace_id?: string;
  antigravity_server_timing?: string;
  mife_upstream_status?: string;
  oneapi_request_id?: string;
  cloudflare_ray?: string;
  cloudflare_cache_status?: string;
}

export interface ResponseHeaderRateLimitBucket {
  limit?: number;
  remaining?: number;
}

export interface ResponseHeaderRateLimitMetadata {
  requests?: ResponseHeaderRateLimitBucket;
  tokens?: ResponseHeaderRateLimitBucket;
}

export interface ResponseHeaderDataPolicyMetadata {
  retention_mode?: string;
  zero_retention?: boolean;
}

export interface ProviderUsageMetadata {
  provider?: string;
  kind?: string;
  state?: string;
  code?: string;
  model?: string;
  unit?: string;
  actual?: number;
  limit?: number;
  remaining?: number;
  overage?: number;
  window_kind?: string;
  observed_at_ms?: number;
  recover_at_ms?: number;
  recover_at_estimated?: boolean;
  source?: string;
}

export interface ResponseHeaderMetadata {
  quota?: ResponseHeaderQuotaMetadata;
  errors?: ResponseHeaderErrorMetadata;
  trace?: ResponseHeaderTraceMetadata;
  routing?: ResponseHeaderRoutingMetadata;
  response?: ResponseHeaderResponseMetadata;
  providers?: ResponseHeaderProviderMetadata;
  rate_limit?: ResponseHeaderRateLimitMetadata;
  data_policy?: ResponseHeaderDataPolicyMetadata;
  provider_usage?: ProviderUsageMetadata;
}

export interface UsageHeaderSnapshot {
  event_hash: string;
  timestamp_ms: number;
  model?: string;
  analytics_model?: string;
  requested_model?: string;
  resolved_model?: string;
  auth_file_snapshot?: string;
  auth_index?: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  source?: string;
  source_hash?: string;
  response_metadata?: ResponseHeaderMetadata;
  header_quota_recover_at_ms?: number | null;
  header_quota_used_percent?: number | null;
  header_quota_plan_type?: string;
  header_error_kind?: string;
  header_error_code?: string;
  header_trace_id?: string;
}

export interface UsageHeaderSnapshotsResponse {
  generated_at_ms: number;
  from_ms: number;
  to_ms: number;
  items: UsageHeaderSnapshot[];
}

export interface MonitoringAnalyticsRecentFailure {
  timestamp_ms: number;
  model: string;
  api_key_hash: string;
  source?: string;
  source_hash: string;
  auth_index: string;
  account_snapshot?: string;
  auth_label_snapshot?: string;
  auth_provider_snapshot?: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  endpoint: string;
  duration_ms: number | null;
  fail_status_code?: number | null;
  fail_summary?: string;
  response_metadata?: ResponseHeaderMetadata;
  header_quota_recover_at_ms?: number | null;
  header_quota_used_percent?: number | null;
  header_quota_plan_type?: string;
  header_error_kind?: string;
  header_error_code?: string;
  header_trace_id?: string;
}

export interface MonitoringAnalyticsEventRow {
  request_id?: string;
  event_hash: string;
  timestamp_ms: number;
  model: string;
  analytics_model?: string;
  requested_model?: string;
  endpoint: string;
  method: string;
  path: string;
  client_ip?: string;
  x_forwarded_for?: string;
  user_agent?: string;
  auth_index: string;
  source: string;
  source_hash: string;
  api_key_hash: string;
  account_snapshot: string;
  auth_label_snapshot: string;
  auth_file_snapshot?: string;
  auth_provider_snapshot: string;
  auth_account_id_snapshot?: string;
  auth_project_id_snapshot?: string;
  resolved_model?: string;
  reasoning_effort?: string;
  service_tier?: string;
  executor_type?: string;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  latency_ms: number | null;
  ttft_ms?: number | null;
  failed: boolean;
  fail_status_code?: number | null;
  fail_summary?: string;
  response_metadata?: ResponseHeaderMetadata;
  header_quota_recover_at_ms?: number | null;
  header_quota_used_percent?: number | null;
  header_quota_plan_type?: string;
  header_error_kind?: string;
  header_error_code?: string;
  header_trace_id?: string;
}

export interface MonitoringAnalyticsEventsResponse {
  items: MonitoringAnalyticsEventRow[];
  next_before_ms: number;
  next_before_id?: number;
  has_more: boolean;
  total_count?: number;
}

export interface MonitoringAnalyticsResponse {
  generated_at_ms: number;
  granularity: 'hour' | 'day' | string;
  summary?: MonitoringAnalyticsSummary;
  summary_comparison?: MonitoringAnalyticsSummaryComparison;
  timeline?: MonitoringAnalyticsTimelinePoint[];
  hourly_distribution?: MonitoringAnalyticsHourlyPoint[];
  heatmap?: MonitoringAnalyticsHeatmapPoint[];
  anomaly_points?: MonitoringAnalyticsAnomalyPoint[];
  model_share?: MonitoringAnalyticsModelShareRow[];
  model_stats?: MonitoringAnalyticsModelStat[];
  channel_share?: MonitoringAnalyticsChannelShareRow[];
  failure_sources?: MonitoringAnalyticsFailureSourceRow[];
  account_stats?: MonitoringAnalyticsAccountStatRow[];
  credential_stats?: MonitoringAnalyticsCredentialStatRow[];
  credential_timeline?: MonitoringAnalyticsCredentialTimelinePoint[];
  api_key_timeline?: MonitoringAnalyticsApiKeyTimelinePoint[];
  api_key_stats?: MonitoringAnalyticsApiKeyStatRow[];
  filter_options?: MonitoringAnalyticsFilterOptions;
  task_buckets?: MonitoringAnalyticsTaskBucketRow[];
  recent_failures?: MonitoringAnalyticsRecentFailure[];
  events?: MonitoringAnalyticsEventsResponse;
  drilldown_preview?: MonitoringAnalyticsEventsResponse;
}

const USAGE_SERVICE_TIMEOUT_MS = 30 * 1000;
const USAGE_SERVICE_TRANSFER_TIMEOUT_MS = 60 * 1000;
const USAGE_IMPORT_CHUNK_TIMEOUT_MS = 5 * 60 * 1000;
const CODEX_INSPECTION_RUN_TIMEOUT_MS = 10 * 60 * 1000;
export {
  LEGACY_USAGE_SERVICE_ID,
  LEGACY_USAGE_SERVICE_IDS,
  LEGACY_USAGE_SERVICE_LAST_CPA_BASE_KEY,
  LEGACY_USAGE_SERVICE_LAST_CPA_BASE_KEYS,
  USAGE_SERVICE_ID,
  USAGE_SERVICE_LAST_CPA_BASE_KEY,
  isUsageServiceId,
  readLastUsageServiceCpaBase,
} from './usageServiceIdentity';

export const normalizeUsageServiceBase = (input: string): string => normalizeApiBase(input);

const buildUrl = (base: string, path: string): string => {
  const normalized = normalizeUsageServiceBase(base).replace(/\/+$/, '');
  return `${normalized}${path}`;
};

const authHeaders = (managementKey?: string) => {
  if (!managementKey) return undefined;
  if (!isValidHeaderCredentialValue(managementKey)) {
    const apiError = new Error('Invalid admin key') as UsageServiceApiError;
    apiError.name = 'UsageServiceApiError';
    apiError.status = 401;
    apiError.code = 'invalid_admin_key';
    throw apiError;
  }
  return { Authorization: `Bearer ${managementKey}` };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

const readOptionalApiKeyAliasString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
};

const normalizeApiKeyAlias = (raw: unknown): ApiKeyAlias | null => {
  if (!isRecord(raw) || Array.isArray(raw)) return null;
  const apiKeyHash = typeof raw.apiKeyHash === 'string' ? raw.apiKeyHash.trim() : '';
  if (!apiKeyHash) return null;
  const alias = typeof raw.alias === 'string' ? raw.alias.trim() : '';
  const item: ApiKeyAlias = {
    apiKeyHash,
    alias,
  };
  if (typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)) {
    item.updatedAtMs = raw.updatedAtMs;
  }
  const apiKeyId = readOptionalApiKeyAliasString(raw.apiKeyId);
  if (apiKeyId !== undefined) item.apiKeyId = apiKeyId;
  const maskedPreview = readOptionalApiKeyAliasString(raw.maskedPreview);
  if (maskedPreview !== undefined) item.maskedPreview = maskedPreview;
  const origin = readOptionalApiKeyAliasString(raw.origin);
  if (origin !== undefined) item.origin = origin;
  const lifecycle = readOptionalApiKeyAliasString(raw.lifecycle);
  if (lifecycle !== undefined) item.lifecycle = lifecycle;
  return item;
};

const normalizeApiKeyAliasesResponse = (raw: unknown): ApiKeyAliasesResponse => {
  if (!isRecord(raw) || Array.isArray(raw) || !Array.isArray(raw.items)) {
    return { items: [] };
  }
  return {
    items: raw.items
      .map(normalizeApiKeyAlias)
      .filter((item): item is ApiKeyAlias => item !== null),
  };
};

const readUsageServiceErrorCode = (value: unknown): string => {
  if (!isRecord(value) || typeof value.code !== 'string') return '';
  return USAGE_SERVICE_ERROR_CODES.has(value.code) ? value.code : '';
};

const fallbackUsageServiceCodeByStatus = (status?: number): string => {
  switch (status) {
    case 401:
      return 'invalid_admin_key';
    case 405:
      return 'method_not_allowed';
    case 412:
    case 428:
      return 'usage_service_not_configured';
    default:
      return '';
  }
};

export const getUsageServiceErrorCode = (error: unknown): string => {
  if (axios.isAxiosError(error)) {
    return (
      readUsageServiceErrorCode(error.response?.data) ||
      fallbackUsageServiceCodeByStatus(error.response?.status)
    );
  }

  if (!isRecord(error)) return '';
  const code = typeof error.code === 'string' ? error.code : '';
  if (USAGE_SERVICE_ERROR_CODES.has(code)) return code;
  return (
    readUsageServiceErrorCode(error.data) ||
    readUsageServiceErrorCode(error.details) ||
    fallbackUsageServiceCodeByStatus(typeof error.status === 'number' ? error.status : undefined)
  );
};

const readUsageServiceErrorMessage = (value: unknown): string => {
  if (!isRecord(value)) return '';
  if (typeof value.error === 'string') return value.error;
  if (typeof value.message === 'string') return value.message;
  return '';
};

const toUsageServiceApiError = (error: unknown): UsageServiceApiError => {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data;
    const message =
      readUsageServiceErrorMessage(data) || error.message || 'Manager Server request failed';
    const apiError = new Error(message) as UsageServiceApiError;
    apiError.name = 'UsageServiceApiError';
    apiError.status = error.response?.status;
    apiError.code = getUsageServiceErrorCode(error) || error.code;
    apiError.details = data;
    apiError.data = data;
    return apiError;
  }

  if (error instanceof Error) return error as UsageServiceApiError;
  const fallback = new Error(
    typeof error === 'string' ? error : 'Manager Server request failed'
  ) as UsageServiceApiError;
  fallback.name = 'UsageServiceApiError';
  return fallback;
};

const withUsageServiceError = async <T>(operation: () => Promise<T>): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    throw toUsageServiceApiError(error);
  }
};

const readHeader = (headers: unknown, name: string): string => {
  if (!headers || typeof headers !== 'object') return '';
  const getter = (headers as { get?: (key: string) => unknown }).get;
  if (typeof getter === 'function') {
    const value = getter.call(headers, name);
    return value === undefined || value === null ? '' : String(value);
  }
  const target = name.toLowerCase();
  const entries = Object.entries(headers as Record<string, unknown>);
  const match = entries.find(([key]) => key.toLowerCase() === target);
  return match?.[1] === undefined || match?.[1] === null ? '' : String(match[1]);
};

const parseContentDispositionFilename = (value: string): string => {
  const utf8Match = value.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const quotedMatch = value.match(/filename="([^"]+)"/i);
  if (quotedMatch?.[1]) return quotedMatch[1].trim();
  const plainMatch = value.match(/filename=([^;]+)/i);
  return plainMatch?.[1]?.trim() || '';
};

export const usageServiceApi = {
  getInfo: async (base: string, managementKey?: string): Promise<UsageServiceInfo> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageServiceInfo>(buildUrl(base, '/usage-service/info'), {
        timeout: USAGE_SERVICE_TIMEOUT_MS,
        headers: authHeaders(managementKey),
      });
      return response.data;
    });
  },

  setup: async (
    base: string,
    payload: UsageServiceSetupRequest,
    adminKey?: string
  ): Promise<void> => {
    await withUsageServiceError(async () => {
      await axios.post(buildUrl(base, '/setup'), payload, {
        timeout: USAGE_SERVICE_TIMEOUT_MS,
        headers: authHeaders(adminKey),
      });
    });
  },

  getManagerConfig: async (
    base: string,
    managementKey?: string
  ): Promise<ManagerConfigResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<ManagerConfigResponse>(
        buildUrl(base, '/usage-service/config'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  saveManagerConfig: async (
    base: string,
    config: ManagerConfig,
    managementKey?: string
  ): Promise<ManagerConfigResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.put<ManagerConfigResponse>(
        buildUrl(base, '/usage-service/config'),
        { config },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  /**
   * `PATCH /usage-service/config` accepts one narrow action per request:
   * the request-monitoring switch (`{ enabled }`), collector tuning
   * (`{ collector }`), or archive retention (`{ retention }`). Combining
   * actions or passing nested `collector.enabled` is rejected with 400.
   */
  setRequestMonitoring: async (
    base: string,
    enabled: boolean,
    managementKey?: string
  ): Promise<ManagerConfigResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.patch<ManagerConfigResponse>(
        buildUrl(base, '/usage-service/config'),
        { enabled },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  patchSettings: async (
    base: string,
    patch:
      | { collector: Partial<Omit<ManagerCollectorConfig, 'enabled'>> }
      | { retention: Partial<Omit<ManagerRetentionConfig, 'envLocked' | 'enabledEnvLocked' | 'retentionDaysEnvLocked'>> },
    managementKey?: string
  ): Promise<ManagerConfigResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.patch<ManagerConfigResponse>(
        buildUrl(base, '/usage-service/config'),
        patch,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  getMaintenanceStatus: async (
    base: string,
    managementKey?: string,
    signal?: AbortSignal
  ): Promise<UsageMaintenanceStatus> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageMaintenanceStatus>(
        buildUrl(base, '/v0/management/usage/maintenance'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  listArchives: async (
    base: string,
    managementKey?: string,
    params: { limit?: number; status?: string; mode?: string; cursor?: string } = {},
    signal?: AbortSignal
  ): Promise<UsageArchiveList> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageArchiveList>(
        buildUrl(base, '/v0/management/usage/archives'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params,
          signal,
        }
      );
      return response.data;
    });
  },

  previewArchive: async (
    base: string,
    managementKey: string | undefined,
    cutoffTimestampMs: number,
    signal?: AbortSignal
  ): Promise<UsageArchivePreview> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageArchivePreview>(
        buildUrl(base, '/v0/management/usage/archives/preview'),
        { cutoff_timestamp_ms: cutoffTimestampMs },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  createArchive: async (
    base: string,
    managementKey: string | undefined,
    cutoffTimestampMs: number,
    signal?: AbortSignal
  ): Promise<UsageArchiveStatusSummary> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageArchiveStatusSummary>(
        buildUrl(base, '/v0/management/usage/archives'),
        { cutoff_timestamp_ms: cutoffTimestampMs },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  getArchiveStatus: async (
    base: string,
    managementKey: string | undefined,
    id: string,
    signal?: AbortSignal
  ): Promise<UsageArchiveStatusSummary> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageArchiveStatusSummary>(
        buildUrl(base, `/v0/management/usage/archives/${encodeURIComponent(id)}`),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  verifyArchive: async (
    base: string,
    managementKey: string | undefined,
    id: string,
    wait = true,
    signal?: AbortSignal
  ): Promise<UsageArchiveStatusSummary> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageArchiveStatusSummary>(
        buildUrl(base, `/v0/management/usage/archives/${encodeURIComponent(id)}/verify`),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: { wait },
          signal,
        }
      );
      return response.data;
    });
  },

  deleteArchive: async (
    base: string,
    managementKey: string | undefined,
    id: string,
    wait = true,
    signal?: AbortSignal
  ): Promise<UsageArchiveStatusSummary> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageArchiveStatusSummary>(
        buildUrl(base, `/v0/management/usage/archives/${encodeURIComponent(id)}/delete`),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: { wait },
          signal,
        }
      );
      return response.data;
    });
  },

  resumeArchive: async (
    base: string,
    managementKey: string | undefined,
    id: string,
    wait = true,
    signal?: AbortSignal,
    expectedStage?: 'archiving' | 'verifying' | 'deleting'
  ): Promise<UsageArchiveStatusSummary> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageArchiveStatusSummary>(
        buildUrl(base, `/v0/management/usage/archives/${encodeURIComponent(id)}/resume`),
        expectedStage ? { expected_stage: expectedStage } : undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: { wait },
          signal,
        }
      );
      return response.data;
    });
  },

  cancelArchive: async (
    base: string,
    managementKey: string | undefined,
    id: string,
    signal?: AbortSignal
  ): Promise<UsageArchiveStatusSummary> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageArchiveStatusSummary>(
        buildUrl(base, `/v0/management/usage/archives/${encodeURIComponent(id)}/cancel`),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  listCodexInspectionRuns: async (
    base: string,
    managementKey?: string,
    limit = 20
  ): Promise<CodexInspectionRunsResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<CodexInspectionRunsResponse>(
        buildUrl(base, '/v0/management/codex-inspection/runs'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: { limit },
        }
      );
      return response.data;
    });
  },

  getCodexInspectionRun: async (
    base: string,
    managementKey: string | undefined,
    id: number
  ): Promise<CodexInspectionRunDetail> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<CodexInspectionRunDetail>(
        buildUrl(base, `/v0/management/codex-inspection/runs/${id}`),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  runCodexInspection: async (
    base: string,
    managementKey?: string
  ): Promise<CodexInspectionRunDetail> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<CodexInspectionRunDetail>(
        buildUrl(base, '/v0/management/codex-inspection/run'),
        undefined,
        {
          timeout: CODEX_INSPECTION_RUN_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  cancelCodexInspectionRun: async (
    base: string,
    managementKey: string | undefined,
    runId: number
  ): Promise<CodexInspectionRunDetail> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<CodexInspectionRunDetail>(
        buildUrl(base, `/v0/management/codex-inspection/runs/${runId}/cancel`),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  executeCodexInspectionActions: async (
    base: string,
    managementKey: string | undefined,
    runId: number,
    resultIds: number[],
    actionOverrides: CodexInspectionActionOverride[] = []
  ): Promise<CodexInspectionActionsResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<CodexInspectionActionsResponse>(
        buildUrl(base, `/v0/management/codex-inspection/runs/${runId}/actions`),
        { resultIds, actionOverrides },
        {
          timeout: CODEX_INSPECTION_RUN_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  getStatus: async (
    base: string,
    managementKey?: string,
    scope?: UsageServiceStatusScope
  ): Promise<UsageServiceStatus> => {
    return withUsageServiceError(async () => {
      const statusPath =
        scope === 'database-maintenance' ? '/status?scope=database-maintenance' : '/status';
      const response = await axios.get<UsageServiceStatus>(buildUrl(base, statusPath), {
        timeout: USAGE_SERVICE_TIMEOUT_MS,
        headers: authHeaders(managementKey),
      });
      return response.data;
    });
  },

  getAccountProcessingPolicy: async (
    base: string,
    managementKey?: string
  ): Promise<AccountProcessingPolicy> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<AccountProcessingPolicy>(
        buildUrl(base, '/usage-service/account-processing-policy'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  getActiveQuotaCooldowns: async (
    base: string,
    managementKey?: string
  ): Promise<QuotaCooldownInfo[]> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<QuotaCooldownsResponse>(
        buildUrl(base, '/usage-service/quota-cooldowns'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data.items ?? [];
    });
  },

  recoverQuotaCooldown: async (
    base: string,
    managementKey: string,
    request: QuotaCooldownRecoveryRequest
  ): Promise<QuotaCooldownRecoveryResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<QuotaCooldownRecoveryResponse>(
        buildUrl(base, '/usage-service/quota-cooldowns/recover'),
        request,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  updateAccountProcessingPolicy: async (
    base: string,
    managementKey: string,
    patch: AccountProcessingPolicyPatch
  ): Promise<AccountProcessingPolicy> => {
    return withUsageServiceError(async () => {
      const response = await axios.patch<AccountProcessingPolicy>(
        buildUrl(base, '/usage-service/account-processing-policy'),
        patch,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  getUsage: async (base: string, managementKey?: string): Promise<UsagePayload> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsagePayload>(buildUrl(base, '/v0/management/usage'), {
        timeout: USAGE_SERVICE_TIMEOUT_MS,
        headers: authHeaders(managementKey),
      });
      return response.data;
    });
  },

  getModelPrices: async (base: string, managementKey?: string): Promise<ModelPricesResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<ModelPricesResponse>(
        buildUrl(base, '/v0/management/model-prices'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  getModelPriceUsageSummary: async (
    base: string,
    managementKey?: string,
    signal?: AbortSignal
  ): Promise<ModelPriceUsageSummaryResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<ModelPriceUsageSummaryResponse>(
        buildUrl(base, '/v0/management/model-prices/usage-summary'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  getModelPriceRuntimeModels: async (
    base: string,
    managementKey?: string,
    signal?: AbortSignal
  ): Promise<ModelPriceRuntimeModelsResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<ModelPriceRuntimeModelsResponse>(
        buildUrl(base, '/v0/management/model-prices/runtime-models'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  saveModelPrices: async (
    base: string,
    prices: Record<string, ModelPrice>,
    managementKey?: string
  ): Promise<ModelPricesResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.put<ModelPricesResponse>(
        buildUrl(base, '/v0/management/model-prices'),
        { prices },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  getApiKeyAliases: async (
    base: string,
    managementKey?: string
  ): Promise<ApiKeyAliasesResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<ApiKeyAliasesResponse>(
        buildUrl(base, '/v0/management/api-key-aliases'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return normalizeApiKeyAliasesResponse(response.data);
    });
  },

  saveApiKeyAliases: async (
    base: string,
    items: ApiKeyAlias[],
    managementKey?: string,
    activeApiKeyHashes?: string[],
    allowOrphanAliasCleanup?: boolean
  ): Promise<ApiKeyAliasesResponse> => {
    return withUsageServiceError(async () => {
      const body: {
        items: ApiKeyAlias[];
        activeApiKeyHashes?: string[];
        allowOrphanAliasCleanup?: boolean;
      } = { items };
      if (activeApiKeyHashes && activeApiKeyHashes.length > 0) {
        body.activeApiKeyHashes = activeApiKeyHashes;
      }
      if (allowOrphanAliasCleanup) {
        body.allowOrphanAliasCleanup = true;
      }
      const response = await axios.put<ApiKeyAliasesResponse>(
        buildUrl(base, '/v0/management/api-key-aliases'),
        body,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return normalizeApiKeyAliasesResponse(response.data);
    });
  },

  deleteApiKeyAlias: async (
    base: string,
    apiKeyHash: string,
    managementKey?: string
  ): Promise<void> => {
    await withUsageServiceError(async () => {
      await axios.delete(
        buildUrl(base, `/v0/management/api-key-aliases/${encodeURIComponent(apiKeyHash)}`),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
    });
  },

  listAccountActionCandidates: async (
    base: string,
    managementKey?: string,
    status = 'pending',
    limit = 100
  ): Promise<AccountActionCandidatesResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<AccountActionCandidatesResponse>(
        buildUrl(base, '/v0/management/account-action-candidates'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: { status, limit },
        }
      );
      return response.data;
    });
  },

  ignoreAccountActionCandidate: async (
    base: string,
    managementKey: string | undefined,
    id: number
  ): Promise<AccountActionCandidateResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<AccountActionCandidateResponse>(
        buildUrl(
          base,
          `/v0/management/account-action-candidates/${encodeURIComponent(String(id))}/ignore`
        ),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  resolveAccountActionCandidate: async (
    base: string,
    managementKey: string | undefined,
    id: number
  ): Promise<AccountActionCandidateResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<AccountActionCandidateResponse>(
        buildUrl(
          base,
          `/v0/management/account-action-candidates/${encodeURIComponent(String(id))}/resolve`
        ),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  enableAccountActionCandidate: async (
    base: string,
    managementKey: string | undefined,
    id: number
  ): Promise<AccountActionCandidateResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<AccountActionCandidateResponse>(
        buildUrl(
          base,
          `/v0/management/account-action-candidates/${encodeURIComponent(String(id))}/enable`
        ),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  deleteAccountActionCandidateAuthFile: async (
    base: string,
    managementKey: string | undefined,
    id: number
  ): Promise<AccountActionCandidateResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.delete<AccountActionCandidateResponse>(
        buildUrl(
          base,
          `/v0/management/account-action-candidates/${encodeURIComponent(String(id))}/auth-file`
        ),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  syncModelPrices: async (
    base: string,
    managementKey?: string,
    modelsOrRequest?: string[] | ModelPriceSyncRequest,
    options?: ModelPriceSyncOptions
  ): Promise<ModelPriceSyncResponse> => {
    return withUsageServiceError(async () => {
      let payload: ModelPriceSyncRequest = {};
      if (Array.isArray(modelsOrRequest)) {
        payload = {
          models: modelsOrRequest,
          ...(options?.includeRuntimeModels ? { includeRuntimeModels: true } : {}),
        };
      } else if (modelsOrRequest && typeof modelsOrRequest === 'object') {
        payload = {
          ...(modelsOrRequest.models !== undefined ? { models: modelsOrRequest.models } : {}),
          ...(modelsOrRequest.includeRuntimeModels || options?.includeRuntimeModels
            ? { includeRuntimeModels: true }
            : {}),
        };
      } else if (options?.includeRuntimeModels) {
        payload = { includeRuntimeModels: true };
      }

      const response = await axios.post<ModelPriceSyncResponse>(
        buildUrl(base, '/v0/management/model-prices/sync'),
        payload,
        {
          timeout: 45 * 1000,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  exportUsage: async (base: string, managementKey?: string): Promise<UsageExportResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<Blob>(buildUrl(base, '/v0/management/usage/export'), {
        timeout: USAGE_SERVICE_TRANSFER_TIMEOUT_MS,
        headers: authHeaders(managementKey),
        responseType: 'blob',
      });
      const contentDisposition = readHeader(response.headers, 'content-disposition');
      return {
        blob: response.data,
        filename: parseContentDispositionFilename(contentDisposition) || 'usage-events.jsonl',
      };
    });
  },

  importUsage: async (
    base: string,
    payload: Blob | string,
    managementKey?: string
  ): Promise<UsageImportResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageImportResponse>(
        buildUrl(base, '/v0/management/usage/import'),
        payload,
        {
          timeout: USAGE_SERVICE_TRANSFER_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },

  createUsageImportSession: async (
    base: string,
    filename: string,
    sizeBytes: number,
    managementKey?: string,
    resumeKey?: string,
    signal?: AbortSignal
  ): Promise<UsageImportSession> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageImportSession>(
        buildUrl(base, '/v0/management/usage/import-sessions'),
        {
          filename,
          size_bytes: sizeBytes,
          ...(resumeKey ? { resume_key: resumeKey } : {}),
        },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  getUsageImportSession: async (
    base: string,
    sessionId: string,
    managementKey?: string,
    signal?: AbortSignal
  ): Promise<UsageImportSession> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageImportSession>(
        buildUrl(base, `/v0/management/usage/import-sessions/${encodeURIComponent(sessionId)}`),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  listUsageImportSessions: async (
    base: string,
    managementKey?: string,
    options: UsageImportSessionListOptions = {},
    signal?: AbortSignal
  ): Promise<UsageImportSessionList> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageImportSessionList>(
        buildUrl(base, '/v0/management/usage/import-sessions'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: {
            ...(options.status ? { status: options.status } : {}),
            limit: options.limit ?? 20,
            ...(options.cursor ? { cursor: options.cursor } : {}),
          },
          signal,
        }
      );
      return response.data;
    });
  },

  uploadUsageImportSessionChunk: async (
    base: string,
    sessionId: string,
    offset: number,
    chunk: Blob,
    managementKey?: string,
    signal?: AbortSignal
  ): Promise<UsageImportSession> => {
    return withUsageServiceError(async () => {
      const response = await axios.put<UsageImportSession>(
        buildUrl(
          base,
          `/v0/management/usage/import-sessions/${encodeURIComponent(sessionId)}/chunk?offset=${offset}`
        ),
        chunk,
        {
          timeout: USAGE_IMPORT_CHUNK_TIMEOUT_MS,
          headers: {
            ...(authHeaders(managementKey) ?? {}),
            'Content-Type': 'application/octet-stream',
          },
          signal,
        }
      );
      return response.data;
    });
  },

  completeUsageImportSession: async (
    base: string,
    sessionId: string,
    managementKey?: string,
    signal?: AbortSignal
  ): Promise<UsageImportSession> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<UsageImportSession>(
        buildUrl(
          base,
          `/v0/management/usage/import-sessions/${encodeURIComponent(sessionId)}/complete`
        ),
        undefined,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },

  cancelUsageImportSession: async (
    base: string,
    sessionId: string,
    managementKey?: string
  ): Promise<UsageImportSession> => {
    return withUsageServiceError(async () => {
      const response = await axios.delete<UsageImportSession>(
        buildUrl(base, `/v0/management/usage/import-sessions/${encodeURIComponent(sessionId)}`),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
        }
      );
      return response.data;
    });
  },
};

export const dashboardApi = {
  getSummary: async (
    base: string,
    managementKey: string | undefined,
    params: DashboardSummaryParams
  ): Promise<DashboardSummaryResponse> => {
    return withUsageServiceError(async () => {
      const query: Record<string, number> = {
        today_start_ms: params.todayStartMs,
      };
      if (params.nowMs !== undefined) query.now_ms = params.nowMs;
      if (params.topModels !== undefined) query.top_models = params.topModels;
      if (params.recentFailures !== undefined) query.recent_failures = params.recentFailures;

      const response = await axios.get<DashboardSummaryResponse>(
        buildUrl(base, '/v0/management/dashboard/summary'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params: query,
        }
      );
      return response.data;
    });
  },
};

export const monitoringAnalyticsApi = {
  getHeaderSnapshots: async (
    base: string,
    managementKey: string | undefined,
    params: { days?: number; limit?: number } = {},
    signal?: AbortSignal
  ): Promise<UsageHeaderSnapshotsResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.get<UsageHeaderSnapshotsResponse>(
        buildUrl(base, '/v0/management/monitoring/header-snapshots'),
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          params,
          signal,
        }
      );
      return response.data;
    });
  },
  getAccountHistory: async (
    base: string,
    managementKey: string | undefined,
    request: MonitoringAccountHistoryRequest,
    signal?: AbortSignal
  ): Promise<MonitoringAccountHistoryResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<MonitoringAccountHistoryResponse>(
        buildUrl(base, '/v0/management/monitoring/account-history'),
        request,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },
  getAccountWindowUsage: async (
    base: string,
    managementKey: string | undefined,
    request: MonitoringAccountWindowUsageRequest,
    signal?: AbortSignal
  ): Promise<MonitoringAccountWindowUsageResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<MonitoringAccountWindowUsageResponse>(
        buildUrl(base, '/v0/management/monitoring/account-window-usage'),
        request,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },
  getAnalytics: async (
    base: string,
    managementKey: string | undefined,
    request: MonitoringAnalyticsRequest,
    signal?: AbortSignal
  ): Promise<MonitoringAnalyticsResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<MonitoringAnalyticsResponse>(
        buildUrl(base, '/v0/management/monitoring/analytics'),
        request,
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },
};

export const accountQuotaSnapshotApi = {
  write: async (
    base: string,
    managementKey: string | undefined,
    entries: AccountQuotaSnapshotWriteEntry[],
    signal?: AbortSignal
  ): Promise<AccountQuotaSnapshotWriteResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<AccountQuotaSnapshotWriteResponse>(
        buildUrl(base, '/v0/management/quota-snapshots'),
        { entries },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },
  query: async (
    base: string,
    managementKey: string | undefined,
    accounts: AccountQuotaSnapshotQueryAccount[],
    options: { nowMs?: number; includeInactive?: boolean } = {},
    signal?: AbortSignal
  ): Promise<AccountQuotaSnapshotQueryResponse> => {
    return withUsageServiceError(async () => {
      const response = await axios.post<AccountQuotaSnapshotQueryResponse>(
        buildUrl(base, '/v0/management/quota-snapshots/query'),
        {
          accounts,
          now_ms: options.nowMs,
          include_inactive: options.includeInactive,
        },
        {
          timeout: USAGE_SERVICE_TIMEOUT_MS,
          headers: authHeaders(managementKey),
          signal,
        }
      );
      return response.data;
    });
  },
};
