/**
 * Quota management types.
 */

// Theme types
export type ThemeColors = { bg: string; text: string; border?: string };
export type TypeColorSet = { light: ThemeColors; dark?: ThemeColors };
export type ResolvedTheme = 'light' | 'dark';

export interface AntigravityQuotaInfo {
  displayName?: string;
  display_name?: string;
  model?: string;
  apiProvider?: string;
  api_provider?: string;
  modelProvider?: string;
  model_provider?: string;
  quotaInfo?: {
    remainingFraction?: number | string;
    remaining_fraction?: number | string;
    remaining?: number | string;
    resetTime?: string;
    reset_time?: string;
  };
  quota_info?: {
    remainingFraction?: number | string;
    remaining_fraction?: number | string;
    remaining?: number | string;
    resetTime?: string;
    reset_time?: string;
  };
}

export type AntigravityModelsPayload = Record<string, AntigravityQuotaInfo>;

export interface AntigravityQuotaSummaryBucketPayload {
  bucketId?: string;
  bucket_id?: string;
  displayName?: string;
  display_name?: string;
  window?: string;
  resetTime?: string;
  reset_time?: string;
  remainingFraction?: number | string;
  remaining_fraction?: number | string;
  description?: string;
}

export interface AntigravityQuotaSummaryGroupPayload {
  displayName?: string;
  display_name?: string;
  description?: string;
  buckets?: AntigravityQuotaSummaryBucketPayload[];
}

export interface AntigravityQuotaSummaryPayload {
  groups?: AntigravityQuotaSummaryGroupPayload[];
  models?: AntigravityModelsPayload;
  defaultAgentModelId?: string;
  default_agent_model_id?: string;
  agentModelSorts?: Array<{
    displayName?: string;
    display_name?: string;
    groups?: Array<{
      modelIds?: string[];
      model_ids?: string[];
    }>;
  }>;
  agent_model_sorts?: Array<{
    displayName?: string;
    display_name?: string;
    groups?: Array<{
      modelIds?: string[];
      model_ids?: string[];
    }>;
  }>;
  commandModelIds?: string[];
  command_model_ids?: string[];
  tabModelIds?: string[];
  tab_model_ids?: string[];
  imageGenerationModelIds?: string[];
  image_generation_model_ids?: string[];
  mqueryModelIds?: string[];
  mquery_model_ids?: string[];
  webSearchModelIds?: string[];
  web_search_model_ids?: string[];
  commitMessageModelIds?: string[];
  commit_message_model_ids?: string[];
  deprecatedModelIds?: Record<
    string,
    {
      newModelId?: string;
      new_model_id?: string;
      oldModelEnum?: string;
      old_model_enum?: string;
      newModelEnum?: string;
      new_model_enum?: string;
    }
  >;
  deprecated_model_ids?: Record<
    string,
    {
      newModelId?: string;
      new_model_id?: string;
      oldModelEnum?: string;
      old_model_enum?: string;
      newModelEnum?: string;
      new_model_enum?: string;
    }
  >;
  tieredModelIds?: Record<string, string[]>;
  tiered_model_ids?: Record<string, string[]>;
}

export interface AntigravityQuotaGroupDefinition {
  id: string;
  label: string;
  identifiers: string[];
  labelFromModel?: boolean;
}

export type QuotaResetAccuracy = 'exact' | 'estimated' | 'unknown';
export type QuotaWindowMode = 'fixed' | 'calendar' | 'rolling' | 'non_window' | 'unknown';
export type QuotaObservationSource =
  | 'api_query'
  | 'response_header'
  | 'response_body'
  | 'inspection';
export type QuotaModelScopeKind = 'all' | 'family' | 'models' | 'product' | 'feature';

export interface QuotaModelScope {
  kind: QuotaModelScopeKind;
  key?: string;
  models?: string[];
  complete?: boolean;
}

export interface CodexUsageWindow {
  used_percent?: number | string;
  usedPercent?: number | string;
  limit_window_seconds?: number | string;
  limitWindowSeconds?: number | string;
  reset_after_seconds?: number | string;
  resetAfterSeconds?: number | string;
  reset_at?: number | string;
  resetAt?: number | string;
}

export interface CodexRateLimitInfo {
  allowed?: boolean;
  limit_reached?: boolean;
  limitReached?: boolean;
  primary_window?: CodexUsageWindow | null;
  primaryWindow?: CodexUsageWindow | null;
  secondary_window?: CodexUsageWindow | null;
  secondaryWindow?: CodexUsageWindow | null;
}

export interface CodexAdditionalRateLimit {
  limit_name?: string;
  limitName?: string;
  metered_feature?: string;
  meteredFeature?: string;
  rate_limit?: CodexRateLimitInfo | null;
  rateLimit?: CodexRateLimitInfo | null;
}

export interface CodexCreditsInfo {
  has_credits?: boolean;
  hasCredits?: boolean;
  unlimited?: boolean;
  overage_limit_reached?: boolean;
  overageLimitReached?: boolean;
  balance?: number | string | null;
  approx_local_messages?: number | string | null;
  approxLocalMessages?: number | string | null;
  approx_cloud_messages?: number | string | null;
  approxCloudMessages?: number | string | null;
}

export interface CodexSpendControlLimitInfo {
  source?: string | null;
  unit?: string | null;
  limit?: number | string | null;
  used?: number | string | null;
  remaining?: number | string | null;
  used_percent?: number | string | null;
  usedPercent?: number | string | null;
  remaining_percent?: number | string | null;
  remainingPercent?: number | string | null;
  reset_after_seconds?: number | string | null;
  resetAfterSeconds?: number | string | null;
  reset_at?: number | string | null;
  resetAt?: number | string | null;
}

export interface CodexSpendControlInfo {
  reached?: boolean;
  individual_limit?: CodexSpendControlLimitInfo | number | string | null;
  individualLimit?: CodexSpendControlLimitInfo | number | string | null;
}

export interface CodexSpendControlLimit {
  source: string | null;
  unit: string | null;
  limit: string | null;
  used: string | null;
  remaining: string | null;
  usedPercent: number | null;
  remainingPercent: number | null;
  resetAfterSeconds: number | null;
  resetAtMs: number | null;
}

export interface CodexRateLimitResetCreditsInfo {
  available_count?: number | string;
  availableCount?: number | string;
}

export interface CodexRateLimitResetCredit {
  id: string;
  status: string;
  grantedAt: string;
  expiresAt: string;
  resetType?: string;
  title?: string | null;
  description?: string | null;
  accountId?: string | null;
}

export interface CodexRateLimitResetCreditObservation {
  id: string | null;
  resetType: string | null;
  status: string | null;
  grantedAt: string | null;
  expiresAt: string | null;
  redeemStartedAt?: string | null;
  redeemedAt?: string | null;
  title?: string | null;
  description?: string | null;
  accountId?: string | null;
}

export interface CodexResetCreditsSummary {
  availableCount: number | null;
  credits: CodexRateLimitResetCredit[];
  rawCredits?: CodexRateLimitResetCreditObservation[];
  payloadAccountId?: string | null;
  creditsObserved: boolean;
  invalidPayload: boolean;
}

export interface CodexConsumableResetCredit extends CodexRateLimitResetCredit {
  resetType: string;
  expiresAtMs: number;
  grantedAtMs: number | null;
}

export type CodexResetCreditSelectionMode = 'auto_fefo' | 'manual';

export type CodexResetCreditSelectionFailureReason =
  | 'not_realtime'
  | 'invalid_payload'
  | 'count_only_no_details'
  | 'incomplete_credit_details'
  | 'account_mismatch'
  | 'duplicate_conflicting_id'
  | 'invalid_credit_payload'
  | 'all_credits_expired'
  | 'no_valid_credits'
  | 'selected_credit_unavailable';

export interface CodexResetCreditSelectionResult {
  ok: boolean;
  mode: CodexResetCreditSelectionMode;
  selectedCredit: CodexConsumableResetCredit | null;
  candidates: CodexConsumableResetCredit[];
  earliestCredit: CodexConsumableResetCredit | null;
  selectedWasEarliest: boolean;
  isListTruncated: boolean;
  observedCount?: number | null;
  reason?: CodexResetCreditSelectionFailureReason;
}

export type CodexResetConsumeOutcome =
  | 'reset'
  | 'already_redeemed'
  | 'nothing_to_reset'
  | 'no_credit'
  | 'unsupported_credit_id'
  | 'rejected'
  | 'outcome_unknown';

export type CodexResetConsumeStatePhase =
  | 'idle'
  | 'verifying'
  | 'confirming'
  | 'revalidating'
  | 'consuming'
  | 'reconciling';

export type CodexResetUnknownReconciliationStatus =
  | 'still_available_unverified'
  | 'target_redeeming'
  | 'unresolved_unknown'
  | 'target_redeemed'
  | 'target_expired'
  | 'target_no_longer_available';

export interface CodexResetUnknownReconciliationResult {
  status: CodexResetUnknownReconciliationStatus;
  targetCreditId: string;
  matchedObservation: CodexRateLimitResetCreditObservation | null;
  remainingCandidates: CodexConsumableResetCredit[];
}

export interface CodexUsagePayload {
  user_id?: string;
  userId?: string;
  account_id?: string;
  accountId?: string;
  email?: string;
  plan_type?: string;
  planType?: string;
  rate_limit?: CodexRateLimitInfo | null;
  rateLimit?: CodexRateLimitInfo | null;
  code_review_rate_limit?: CodexRateLimitInfo | null;
  codeReviewRateLimit?: CodexRateLimitInfo | null;
  additional_rate_limits?: CodexAdditionalRateLimit[] | null;
  additionalRateLimits?: CodexAdditionalRateLimit[] | null;
  credits?: CodexCreditsInfo | null;
  spend_control?: CodexSpendControlInfo | null;
  spendControl?: CodexSpendControlInfo | null;
  rate_limit_reached_type?: string | null;
  rateLimitReachedType?: string | null;
  promo?: unknown;
  referral_beacon?: unknown;
  referralBeacon?: unknown;
  rate_limit_reset_credits?: CodexRateLimitResetCreditsInfo | null;
  rateLimitResetCredits?: CodexRateLimitResetCreditsInfo | null;
  subscription_active_until?: string | number | null;
  subscriptionActiveUntil?: string | number | null;
}

// Claude API payload types
export interface ClaudeUsageWindow {
  utilization: number;
  resets_at: string;
}

export interface ClaudeExtraUsage {
  is_enabled: boolean;
  monthly_limit: number;
  used_credits: number;
  utilization: number | null;
}

export interface ClaudeUsageLimit {
  kind?: unknown;
  group?: unknown;
  percent?: unknown;
  utilization?: unknown;
  resets_at?: unknown;
  resetsAt?: unknown;
  reset_at?: unknown;
  resetAt?: unknown;
  scope?: unknown;
  is_active?: unknown;
  isActive?: unknown;
}

export interface ClaudeUsagePayload {
  five_hour?: ClaudeUsageWindow | null;
  seven_day?: ClaudeUsageWindow | null;
  seven_day_oauth_apps?: ClaudeUsageWindow | null;
  seven_day_opus?: ClaudeUsageWindow | null;
  seven_day_sonnet?: ClaudeUsageWindow | null;
  seven_day_cowork?: ClaudeUsageWindow | null;
  iguana_necktie?: ClaudeUsageWindow | null;
  limits?: ClaudeUsageLimit[] | null;
  extra_usage?: ClaudeExtraUsage | null;
}

export interface ClaudeProfileResponse {
  account?: {
    uuid?: string;
    full_name?: string;
    display_name?: string;
    email?: string;
    has_claude_max?: boolean;
    has_claude_pro?: boolean;
    created_at?: string;
  };
  organization?: {
    uuid?: string;
    name?: string;
    organization_type?: string;
    billing_type?: string;
    rate_limit_tier?: string;
    has_extra_usage_enabled?: boolean;
    subscription_status?: string;
    subscription_created_at?: string;
  };
}

export interface ClaudeQuotaWindow {
  id: string;
  label: string;
  labelKey?: string;
  usedPercent: number | null;
  resetLabel: string;
  resetAtMs?: number | null;
  resetAccuracy?: QuotaResetAccuracy;
  limitWindowSeconds?: number | null;
  modelScope?: QuotaModelScope;
}

export interface CredentialScopedQuotaState {
  authFileKey?: string;
  authFileName?: string;
  authIndex?: string | null;
  authFileIdentityVerified?: boolean;
  fetchedAtMs?: number;
  failedAtMs?: number;
}

export interface ClaudeQuotaState extends CredentialScopedQuotaState {
  status: 'idle' | 'loading' | 'success' | 'error';
  windows: ClaudeQuotaWindow[];
  quotaInventoryObserved?: boolean;
  extraUsage?: ClaudeExtraUsage | null;
  planType?: string | null;
  error?: string;
  errorStatus?: number;
}

// Quota state types
export interface AntigravityQuotaGroup {
  id: string;
  label: string;
  description?: string;
  models?: string[];
  buckets: AntigravityQuotaBucket[];
}

export interface AntigravityQuotaSubscription {
  plan: string | null;
  tierName: string | null;
  tierId: string | null;
}

export interface AntigravityQuotaBucket {
  id: string;
  label: string;
  window?: string;
  remainingFraction: number;
  resetTime?: string;
  description?: string;
}

export interface AntigravityQuotaState extends CredentialScopedQuotaState {
  status: 'idle' | 'loading' | 'success' | 'error';
  groups: AntigravityQuotaGroup[];
  quotaInventoryObserved?: boolean;
  subscription?: AntigravityQuotaSubscription | null;
  serverTimeOffsetMs?: number | null;
  error?: string;
  errorStatus?: number;
}

export interface CodexQuotaWindow {
  id: string;
  label: string;
  labelKey?: string;
  labelParams?: Record<string, string | number>;
  usedPercent: number | null;
  resetLabel: string;
  resetAtMs?: number | null;
  resetAccuracy?: QuotaResetAccuracy;
  limitWindowSeconds?: number | null;
  observationSource?: QuotaObservationSource;
  observedAtMs?: number | null;
  quotaProgressObservedAtMs?: number | null;
  modelScope?: QuotaModelScope;
  providerWindowAliases?: string[];
}

export interface CodexQuotaState extends CredentialScopedQuotaState {
  status: 'idle' | 'loading' | 'success' | 'error';
  windows: CodexQuotaWindow[];
  quotaInventoryObserved?: boolean;
  planType?: string | null;
  activeLimit?: string | null;
  creditsHasCredits?: boolean | null;
  creditsUnlimited?: boolean | null;
  creditsBalance?: string | null;
  creditsOverageLimitReached?: boolean | null;
  creditsApproxLocalMessages?: number | null;
  creditsApproxCloudMessages?: number | null;
  spendControlReached?: boolean | null;
  spendControlIndividualLimit?: CodexSpendControlLimit | null;
  rateLimitReachedType?: string | null;
  primaryOverSecondaryLimitPercent?: number | null;
  subscriptionActiveUntil?: string | number | null;
  rateLimitResetCreditsAvailableCount?: number | null;
  rateLimitResetCredits?: CodexRateLimitResetCredit[];
  rateLimitResetCreditsError?: string | null;
  resetCreditsCountSource?: 'summary' | 'dedicated';
  resetCreditsEvidenceAtMs?: number | null;
  resetCreditsCountEvidenceAtMs?: number | null;
  resetCreditsDetailEvidenceAtMs?: number | null;
  resetCreditsDetailStale?: boolean;
  error?: string;
  errorStatus?: number;
  observedFromUsageHeaders?: boolean;
  observedModelScope?: QuotaModelScope;
  observedResetCreditsUnknown?: boolean;
  observedAtMs?: number;
  observedTraceId?: string;
  observedErrorKind?: string;
  observedErrorCode?: string;
}

// Kimi API payload types
export interface KimiUsageDetail {
  used?: number | string;
  limit?: number | string;
  remaining?: number | string;
  name?: string;
  title?: string;
  resetAt?: string | number;
  reset_at?: string | number;
  resetTime?: string | number;
  reset_time?: string | number;
  resetIn?: number | string;
  reset_in?: number | string;
  ttl?: number | string;
}

export interface KimiLimitWindow {
  duration?: number | string;
  timeUnit?: string;
}

export interface KimiLimitItem {
  name?: string;
  title?: string;
  scope?: string;
  detail?: KimiUsageDetail;
  window?: KimiLimitWindow;
  used?: number | string;
  limit?: number | string;
  remaining?: number | string;
  duration?: number | string;
  timeUnit?: string;
  resetAt?: string | number;
  reset_at?: string | number;
  resetTime?: string | number;
  reset_time?: string | number;
  resetIn?: number | string;
  reset_in?: number | string;
  ttl?: number | string;
}

export interface KimiUsageEntry {
  scope?: string;
  detail?: KimiUsageDetail;
  limits?: KimiLimitItem[];
}

export interface KimiUsagePayload {
  usage?: KimiUsageDetail;
  limits?: KimiLimitItem[];
  usages?: KimiUsageEntry[];
}

export interface KimiQuotaRow {
  id: string;
  label?: string;
  labelKey?: string;
  labelParams?: Record<string, string | number>;
  used: number;
  limit: number;
  resetHint?: string;
  resetAtMs?: number | null;
  resetAccuracy?: QuotaResetAccuracy;
  scope?: string;
  limitWindowSeconds?: number | null;
}

export interface KimiQuotaState extends CredentialScopedQuotaState {
  status: 'idle' | 'loading' | 'success' | 'error';
  rows: KimiQuotaRow[];
  quotaInventoryObserved?: boolean;
  error?: string;
  errorStatus?: number;
}

// xAI/Grok API payload types
export interface XaiBillingCent extends Record<string, unknown> {
  val?: number | string;
  value?: number | string;
}

export type XaiBillingPeriodType = 'weekly' | 'monthly' | 'unknown';
export interface XaiBillingPeriod {
  type?: string;
  start?: string;
  end?: string;
}

export interface XaiBillingProductUsage {
  product?: string;
  usagePercent?: number | string | null;
  usage_percent?: number | string | null;
}

export type XaiProductUsage = XaiBillingProductUsage;

export interface XaiProductUsageSummary {
  product: string;
  usagePercent: number | null;
}

export interface XaiBillingCycle {
  billingPeriodStart?: string;
  billing_period_start?: string;
  billingPeriodEnd?: string;
  billing_period_end?: string;
}

export interface XaiBillingUsage {
  includedUsed?: XaiBillingCent | number | string | null;
  included_used?: XaiBillingCent | number | string | null;
  onDemandUsed?: XaiBillingCent | number | string | null;
  on_demand_used?: XaiBillingCent | number | string | null;
  totalUsed?: XaiBillingCent | number | string | null;
  total_used?: XaiBillingCent | number | string | null;
}

export interface XaiBillingConfig {
  currentPeriod?: XaiBillingPeriod | null;
  current_period?: XaiBillingPeriod | null;
  creditUsagePercent?: number | string | null;
  credit_usage_percent?: number | string | null;
  productUsage?: XaiProductUsage[] | null;
  product_usage?: XaiProductUsage[] | null;
  monthlyLimit?: XaiBillingCent | number | string | null;
  monthly_limit?: XaiBillingCent | number | string | null;
  used?: XaiBillingCent | number | string | null;
  onDemandCap?: XaiBillingCent | number | string | null;
  on_demand_cap?: XaiBillingCent | number | string | null;
  onDemandUsed?: XaiBillingCent | number | string | null;
  on_demand_used?: XaiBillingCent | number | string | null;
  billingPeriodStart?: string;
  billing_period_start?: string;
  billingPeriodEnd?: string;
  billing_period_end?: string;
  billingCycle?: XaiBillingCycle | null;
  billing_cycle?: XaiBillingCycle | null;
  usage?: XaiBillingUsage | null;
}

export interface XaiBillingPayload {
  config?: XaiBillingConfig | null;
  currentPeriod?: XaiBillingPeriod | null;
  current_period?: XaiBillingPeriod | null;
  creditUsagePercent?: number | string | null;
  credit_usage_percent?: number | string | null;
  productUsage?: XaiProductUsage[] | null;
  product_usage?: XaiProductUsage[] | null;
  monthlyLimit?: XaiBillingCent | number | string | null;
  monthly_limit?: XaiBillingCent | number | string | null;
  used?: XaiBillingCent | number | string | null;
  onDemandCap?: XaiBillingCent | number | string | null;
  on_demand_cap?: XaiBillingCent | number | string | null;
  onDemandUsed?: XaiBillingCent | number | string | null;
  on_demand_used?: XaiBillingCent | number | string | null;
  billingPeriodStart?: string;
  billing_period_start?: string;
  billingPeriodEnd?: string;
  billing_period_end?: string;
  billingCycle?: XaiBillingCycle | null;
  billing_cycle?: XaiBillingCycle | null;
  usage?: XaiBillingUsage | null;
}

export interface XaiProductUsageSummary {
  product: string;
  usagePercent: number | null;
}

export interface XaiBillingDiagnostic {
  classification: string;
  statusCode: number | null;
  message: string;
}

export interface XaiOfficialApiHealth {
  source: 'api.x.ai/v1/me';
  userId: string | null;
  teamId: string | null;
  teamBlocked: boolean | null;
}

export interface XaiSubscriptionInfo {
  planType: string | null;
  source: 'user' | 'settings';
  observedAtMs: number;
}

export interface XaiBillingSummary {
  periodType: XaiBillingPeriodType;
  usagePercent: number | null;
  periodStart?: string;
  periodEnd?: string;
  productUsage: XaiProductUsageSummary[];
  monthlyLimitCents: number | null;
  usedCents: number | null;
  includedUsedCents: number | null;
  onDemandCapCents: number | null;
  onDemandUsedCents: number | null;
  onDemandUsedPercent: number | null;
  billingPeriodStart?: string;
  billingPeriodEnd?: string;
  usedPercent: number | null;
  officialApiHealth?: XaiOfficialApiHealth;
  partial?: boolean;
  diagnostics?: XaiBillingDiagnostic[];
  rateLimited?: boolean;
  subscription?: XaiSubscriptionInfo;
  /** A prior subscription observation was discarded; file metadata cannot replace it. */
  subscriptionSuperseded?: boolean;
}

export interface XaiQuotaState extends CredentialScopedQuotaState {
  status: 'idle' | 'loading' | 'success' | 'error';
  billing: XaiBillingSummary | null;
  error?: string;
  errorStatus?: number;
}

export interface DevinQuotaWindow {
  id: 'daily' | 'weekly';
  label?: string;
  remainingPercent: number | null;
  resetAtMs: number | null;
  periodHours: number;
}

export interface DevinQuotaData {
  windows: DevinQuotaWindow[];
  observedAtMs: number | null;
  plan: string | null;
  planStartMs: number | null;
  planEndMs: number | null;
}

export interface DevinQuotaState
  extends CredentialScopedQuotaState,
    DevinQuotaData {
  status: 'idle' | 'loading' | 'success' | 'error';
  error?: string;
  errorStatus?: number;
}

export interface MetaQuotaWindow {
  id: 'window' | 'weekly';
  usedPercent: number | null;
  resetAtMs: number | null;
  resetAccuracy: QuotaResetAccuracy;
  limitWindowSeconds: number | null;
  quotaProgressObservedAtMs: number | null;
}

export interface MetaQuotaData {
  windows: MetaQuotaWindow[];
  observedAtMs: number;
  plan: string | null;
  isSubscriptionActive: boolean | null;
  quotaInventoryObserved: boolean;
}

export interface MetaQuotaState
  extends CredentialScopedQuotaState,
    MetaQuotaData {
  status: 'idle' | 'loading' | 'success' | 'error';
  error?: string;
  errorStatus?: number;
}

