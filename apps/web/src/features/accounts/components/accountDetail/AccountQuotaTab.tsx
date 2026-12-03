import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { JSX } from 'react';
import { Button } from '@/components/ui/Button';
import {
  IconBinary,
  IconChartLine,
  IconCheck,
  IconDollarSign,
  IconRefreshCw,
} from '@/components/ui/icons';
import type { AccountDetailViewModel } from '@/features/accounts/model/accountDetailViewModel';
import {
  formatPercent,
  formatQuotaResetTimestamp,
  getQuotaResetRemainingDuration,
} from '@/features/accounts/model/accountsPagePresentation';
import {
  getAccountQuotaSemanticGroup,
} from '@/features/accounts/model/accountQuotaDisplayWindows';
import { useInterval } from '@/hooks/useInterval';
import { formatCompactNumber, formatUsd } from '@/utils/usage';
import { QuotaWindowCard } from '../QuotaWindowCard';
import styles from '@/features/accounts/AccountsPage.module.scss';

type MetricTone = 'blue' | 'green' | 'teal' | 'amber';

interface MetricCellProps {
  icon: JSX.Element;
  tone: MetricTone;
  label: string;
  value: string;
  valueTitle?: string;
}

const metricIconClass = (tone: MetricTone): string => {
  switch (tone) {
    case 'blue':
      return `${styles.metricIcon} ${styles.metricIconBlue}`;
    case 'green':
      return `${styles.metricIcon} ${styles.metricIconGreen}`;
    case 'teal':
      return `${styles.metricIcon} ${styles.metricIconTeal}`;
    case 'amber':
      return `${styles.metricIcon} ${styles.metricIconAmber}`;
    default:
      return styles.metricIcon;
  }
};

const metricCardClass = (tone: MetricTone): string => {
  switch (tone) {
    case 'blue':
      return styles.quotaSummaryMetricBlue;
    case 'green':
      return styles.quotaSummaryMetricGreen;
    case 'teal':
      return styles.quotaSummaryMetricTeal;
    case 'amber':
      return styles.quotaSummaryMetricAmber;
    default:
      return '';
  }
};

const MetricCell = ({ icon, tone, label, value, valueTitle }: MetricCellProps): JSX.Element => {
  const tooltipId = useId();
  const hasValueTooltip = valueTitle !== undefined && valueTitle !== value;

  return (
    <div className={`${styles.quotaSummaryMetric} ${metricCardClass(tone)}`}>
      <div className={styles.quotaSummaryMetricHeader} data-account-quota-metric-header="true">
        <span className={metricIconClass(tone)} aria-hidden="true">
          {icon}
        </span>
        <span className={styles.quotaSummaryMetricLabel}>{label}</span>
      </div>
      <span className={styles.quotaSummaryValueWrap} data-account-quota-metric-value="true">
        <strong
          className={styles.quotaSummaryValue}
          tabIndex={hasValueTooltip ? 0 : undefined}
          aria-describedby={hasValueTooltip ? tooltipId : undefined}
        >
          {value}
        </strong>
        {hasValueTooltip ? (
          <span id={tooltipId} className={styles.quotaSummaryValueTooltip} role="tooltip">
            <span className={styles.quotaSummaryValueTooltipLabel}>{label}</span>
            <span className={styles.quotaSummaryValueTooltipValue}>{valueTitle}</span>
          </span>
        ) : null}
      </span>
    </div>
  );
};

interface AccountQuotaTabProps {
  detailView: AccountDetailViewModel;
  windowUsageError: string;
  historyAvailable: boolean;
  historyRefreshing: boolean;
  onRefreshHistory: () => void;
  onResetQuota: () => void;
  resetQuotaDisabled: boolean;
  clearCooldown?: { onClick: () => void; loading: boolean; disabled: boolean; disabledReason?: string };
  gatewayCooldown?: { recoverAtMs?: number };
}

const renderResetCreditRemainingText = (
  expiresAtMs: number,
  nowMs: number,
  t: (key: string, options?: Record<string, unknown>) => string
): string => {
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
};

export function AccountQuotaTab({
  detailView,
  windowUsageError,
  historyAvailable,
  historyRefreshing,
  onRefreshHistory,
  onResetQuota,
  resetQuotaDisabled,
  clearCooldown,
  gatewayCooldown,
}: AccountQuotaTabProps) {
  const { t, i18n } = useTranslation();
  const history = detailView.history;
  const allWindows = detailView.quota.windows;
  const standardWindows = allWindows.filter(
    (window) => getAccountQuotaSemanticGroup(window) === 'standard'
  );
  const modelWindows = allWindows.filter(
    (window) => getAccountQuotaSemanticGroup(window) === 'model'
  );
  const otherQuotaItems = allWindows.filter(
    (window) => getAccountQuotaSemanticGroup(window) === 'other'
  );

  const formatNumber = (value: number) => new Intl.NumberFormat(i18n.language).format(value);
  const formatTime = (value: number | null) =>
    value
      ? new Intl.DateTimeFormat(i18n.language, {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        }).format(value)
      : '-';

  const hasResetRecords =
    detailView.quota.resetCreditsAvailableCount !== null ||
    detailView.quota.resetCreditExpiries.length > 0;
  const shouldShowResetRecords = detailView.identity.provider === 'codex' && hasResetRecords;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useInterval(() => setNowMs(Date.now()), shouldShowResetRecords ? 60_000 : null);
  const visibleResetCreditExpiries = detailView.quota.resetCreditExpiries.filter(
    (item) => item.expiresAtMs > nowMs
  );

  return (
    <div className={styles.quotaTab} data-account-quota-tab="true">
      <div className={styles.quotaTabHeader}>
        <div className={styles.quotaPageHeading}>
          <h2 className={styles.quotaPageTitle}>{t('accounts.detail_tab_quota')}</h2>
          <p>{t('accounts.detail_quota_window_usage_desc')}</p>
        </div>
        <div className={styles.quotaTabActions}>
          <Button
            variant="secondary"
            size="sm"
            onClick={onRefreshHistory}
            disabled={!historyAvailable || historyRefreshing}
            loading={historyRefreshing}
            title={!historyAvailable ? t('accounts.history_unavailable') : undefined}
          >
            {!historyRefreshing ? <IconRefreshCw size={15} /> : null}
            {t('accounts.refresh_history')}
          </Button>
        </div>
      </div>

      <section className={styles.quotaSummaryPanel} data-account-quota-usage-summary="true">
        <div className={styles.quotaSummaryHeading}>
          <h3>{t('accounts.detail_total_usage', { defaultValue: '凭证总体用量' })}</h3>
          <div className={styles.quotaSummaryMeta}>
            <span>{t('accounts.detail_usage_time_range', { defaultValue: '统计时间范围' })}</span>
            <strong>
              {history
                ? `${formatTime(history.firstSeenMs)} — ${formatTime(history.lastSeenMs)}`
                : t('accounts.detail_usage_time_empty', { defaultValue: '暂无使用时间范围' })}
            </strong>
          </div>
        </div>
        <div className={styles.quotaSummaryMetrics} data-account-quota-metrics="true">
          <MetricCell
            icon={<IconChartLine size={20} />}
            tone="blue"
            label={t('accounts.detail_total_requests')}
            value={history ? formatCompactNumber(history.totalRequests) : '-'}
            valueTitle={history ? formatNumber(history.totalRequests) : undefined}
          />
          <MetricCell
            icon={<IconBinary size={20} />}
            tone="teal"
            label={t('accounts.detail_total_tokens')}
            value={history ? formatCompactNumber(history.totalTokens) : '-'}
            valueTitle={history ? formatNumber(history.totalTokens) : undefined}
          />
          <MetricCell
            icon={<IconDollarSign size={20} />}
            tone="amber"
            label={t('accounts.detail_total_cost')}
            value={history?.totalCost != null ? formatUsd(history.totalCost) : '-'}
          />
          <MetricCell
            icon={<IconCheck size={20} />}
            tone="green"
            label={t('accounts.detail_success_rate')}
            value={formatPercent(history?.successRate, 2)}
          />
        </div>
      </section>

      {windowUsageError ? <div className={styles.errorBox}>{windowUsageError}</div> : null}



      {standardWindows.length > 0 || allWindows.length === 0 ? (
        <section className={styles.quotaSection} data-quota-window-group="standard">
          <div className={styles.quotaSectionHeading}>
            <h3>{t('accounts.detail_quota_standard_title', { defaultValue: '标准额度' })}</h3>
            <span>
              {t('accounts.detail_quota_standard_desc', {
                defaultValue: '账号级配额；窗口边界可用时提供区间统计。',
              })}
            </span>
          </div>
          {standardWindows.length > 0 ? (
            <div className={styles.quotaCardList}>
              {standardWindows.map((window) => (
                <QuotaWindowCard
                  key={window.key}
                  window={window}
                  mode="standard"
                  locale={i18n.language}
                />
              ))}
            </div>
          ) : (
            <p className={styles.quotaEmpty}>{t('accounts.detail_no_quota_windows')}</p>
          )}
        </section>
      ) : null}

      {modelWindows.length > 0 ? (
        <section className={styles.quotaSection} data-quota-window-group="model">
          <div className={styles.quotaSectionHeading}>
            <h3>{t('accounts.detail_quota_model_title', { defaultValue: '模型额度' })}</h3>
            <span>
              {t('accounts.detail_quota_model_desc', {
                defaultValue: '模型范围配额；窗口边界可用时提供区间统计。',
              })}
            </span>
          </div>
          <div className={styles.quotaCardList}>
            {modelWindows.map((window) => (
              <QuotaWindowCard
                key={window.key}
                window={window}
                mode="model"
                locale={i18n.language}
              />
            ))}
          </div>
        </section>
      ) : null}

      {otherQuotaItems.length > 0 ? (
        <section className={styles.quotaSection} data-quota-window-group="other">
          <div className={styles.quotaSectionHeading}>
            <h3>{t('accounts.detail_quota_other_items', { defaultValue: '其他额度项' })}</h3>
            <span>
              {t('accounts.detail_quota_other_items_desc', {
                defaultValue: '金额、产品及其他不属于已识别标准或模型窗口的额度。',
              })}
            </span>
          </div>
          <div className={styles.quotaCardList}>
            {otherQuotaItems.map((window) => (
              <QuotaWindowCard
                key={window.key}
                window={window}
                mode="other"
                locale={i18n.language}
              />
            ))}
          </div>
        </section>
      ) : null}

      {detailView.quota.cooldown || gatewayCooldown || clearCooldown ? (
        <section className={styles.quotaSection}>
          <div className={styles.quotaResetCard}>
            <div className={styles.quotaResetHeader}>
              <div className={styles.quotaResetTitle}>
                <h3>{t('accounts.detail_cooldown')}</h3>
                {clearCooldown ? <span>{t('codex_quota.cooldown_clear_description')}</span> : null}
                {clearCooldown?.disabledReason ? <span>{clearCooldown.disabledReason}</span> : null}
              </div>
              {clearCooldown ? (
                <Button
                  variant="secondary"
                  size="sm"
                  data-quota-clear-cooldown="true"
                  onClick={clearCooldown.onClick}
                  disabled={clearCooldown.disabled}
                  loading={clearCooldown.loading}
                >
                  {t('codex_quota.cooldown_clear_action')}
                </Button>
              ) : null}
            </div>
            {detailView.quota.cooldown ? (
              <div className={styles.quotaResetCooldown}>
                <span>{t('codex_quota.cooldown_source_manager')}</span>
                {detailView.quota.cooldown.reasonCode ? (
                  <span>{detailView.quota.cooldown.reasonCode === 'codex_usage_limit_reached'
                    ? t('codex_quota.cooldown_reason_quota')
                    : t('codex_quota.cooldown_reason', { reason: detailView.quota.cooldown.reasonCode })}</span>
                ) : null}
                {detailView.quota.cooldown.recoverAtMs > 0 ? (
                  <strong
                    data-quota-cooldown-recover-at="true"
                    aria-label={t('accounts.health_detail_cooldown', {
                      recoverAt: formatQuotaResetTimestamp(detailView.quota.cooldown.recoverAtMs, i18n.language),
                    })}
                  >
                    {formatQuotaResetTimestamp(detailView.quota.cooldown.recoverAtMs, i18n.language)}
                  </strong>
                ) : null}
              </div>
            ) : null}
            {gatewayCooldown ? (
              <div className={styles.quotaResetCooldown}>
                <span>{t('codex_quota.cooldown_source_gateway')}</span>
                <span>{t('codex_quota.cooldown_reason_quota')}</span>
                {gatewayCooldown.recoverAtMs ? (
                  <strong>
                    {t('accounts.health_detail_cooldown', {
                      recoverAt: formatQuotaResetTimestamp(gatewayCooldown.recoverAtMs, i18n.language),
                    })}
                  </strong>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {shouldShowResetRecords ? (
        <section
          id="quota-reset-records"
          className={styles.quotaSection}
          data-account-quota-evidence="true"
          data-account-quota-reset-records="true"
          data-account-detail-anchor="reset-records"
        >
          <div className={styles.quotaResetCard} data-quota-evidence-panel="reset">
            <div className={styles.quotaResetHeader}>
              <div className={styles.quotaResetHeaderMain}>
                <span
                  className={`${styles.quotaPanelIcon} ${styles.quotaResetIcon}`}
                  aria-hidden="true"
                >
                  <IconRefreshCw size={16} />
                </span>
                <div className={styles.quotaResetTitle}>
                  <h3>{t('accounts.detail_quota_reset_records', { defaultValue: '重置记录' })}</h3>
                  <span>{t('codex_quota.reset_credits_card_subtitle')}</span>
                </div>
              </div>
              <div className={styles.quotaResetHeaderActions}>
                {detailView.quota.resetCreditsAvailableCount !== null ? (
                  <div className={styles.quotaResetCount} data-quota-reset-count="true">
                    <span>{t('codex_quota.reset_credits_available_label')}</span>
                    <strong>{detailView.quota.resetCreditsAvailableCount}</strong>
                    <span className={styles.quotaResetCountUnit}>
                      {t('codex_quota.reset_credits_unit')}
                    </span>
                  </div>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  className={styles.quotaResetAction}
                  data-quota-reset-action="true"
                  onClick={onResetQuota}
                  disabled={resetQuotaDisabled}
                >
                  <IconRefreshCw size={14} />
                  {t('codex_quota.reset_action_button')}
                </Button>
              </div>
            </div>
            {detailView.quota.resetCreditsAvailableCount === 0 ? (
              <div className={styles.quotaResetAvailabilityNote} role="status">
                {t('codex_quota.reset_credits_unavailable_label')}
              </div>
            ) : null}
            {visibleResetCreditExpiries.length > 0 ? (
              <div className={styles.quotaResetExpirySection}>
                <span className={styles.quotaResetExpiryLabel}>
                  {t('codex_quota.reset_credits_expected_expiry_label')}
                </span>
                <div className={styles.quotaResetExpiryList}>
                  {visibleResetCreditExpiries.map((item, index) => (
                    <div
                      key={`${item.id}:${item.expiresAtMs}`}
                      className={styles.quotaResetExpiryItem}
                    >
                      <span>{t('codex_quota.reset_credit_expiry_item', { index: index + 1 })}</span>
                      <strong data-quota-reset-credit-expiry={item.id}>
                        {renderResetCreditRemainingText(item.expiresAtMs, nowMs, t)}{' '}
                        · {formatQuotaResetTimestamp(item.expiresAtMs, i18n.language)}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
