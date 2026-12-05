import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { JSX, ReactNode } from 'react';
import type { ClaudeResetStatus } from '@/types';
import { getClaudeResetsRemaining } from '@/utils/quota/claudeReset';
import { Button } from '@/components/ui/Button';
import {
  DrawerEmptyBox,
  DrawerNotice,
  DrawerSectionCard,
} from '@/components/common/WorkspaceDrawer';
import {
  IconBinary,
  IconChartLine,
  IconCheck,
  IconDatabaseZap,
  IconDollarSign,
  IconModelCluster,
  IconRefreshCw,
} from '@/components/ui/icons';
import type { AccountDetailViewModel } from '@/features/accounts/model/accountDetailViewModel';
import {
  formatPercent,
  formatQuotaResetTimestamp,
  getQuotaResetRemainingDays,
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
  onResetQuota: (preferredCreditId?: string) => void;
  resetQuotaDisabled: boolean;
  hasPendingResetIntent?: boolean;
  claudeResetControl?: ReactNode;
  claudeResetStatus?: ClaudeResetStatus | null;
}

export function AccountQuotaTab({
  detailView,
  windowUsageError,
  historyAvailable,
  historyRefreshing,
  onRefreshHistory,
  onResetQuota,
  resetQuotaDisabled,
  hasPendingResetIntent,
  claudeResetControl,
  claudeResetStatus,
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

  const isTruncatedResetCreditList =
    detailView.quota.resetCreditsAvailableCount !== null &&
    detailView.quota.resetCreditsAvailableCount > detailView.quota.resetCreditExpiries.length;
  const isClaude = detailView.identity.provider === 'claude';
  const [nowMs, setNowMs] = useState(() => Date.now());
  const resetCount = isClaude
    ? getClaudeResetsRemaining(claudeResetStatus, nowMs)
    : detailView.quota.resetCreditsAvailableCount;
  const resetCreditExpiries: Array<{ id: string; expiresAtMs: number; label?: string }> = isClaude
    ? (claudeResetStatus?.grants ?? [])
        .filter((grant) => grant.resetsLeft > 0 && (!grant.startsAt || Date.parse(grant.startsAt) <= nowMs))
        .map((grant) => ({ id: grant.id, label: grant.label || grant.id,
          expiresAtMs: Date.parse(grant.endsAt ?? '') }))
        .filter((grant) => Number.isFinite(grant.expiresAtMs) && grant.expiresAtMs > nowMs)
        .sort((left, right) => left.expiresAtMs - right.expiresAtMs)
    : detailView.quota.resetCreditExpiries;
  const hasResetRecords = resetCount !== null || resetCreditExpiries.length > 0;
  const shouldShowResetRecords = isClaude
    ? Boolean(claudeResetControl) || hasResetRecords
    : hasResetRecords || Boolean(hasPendingResetIntent);
  useInterval(() => setNowMs(Date.now()), shouldShowResetRecords ? 60_000 : null);

  return (
    <div
      className={styles.quotaTab}
      role="region"
      aria-label={t('accounts.detail_tab_quota')}
      data-account-quota-tab="true"
    >
      <DrawerSectionCard
        variant="highlight"
        icon={<IconChartLine size={18} />}
        title={t('accounts.detail_total_usage', { defaultValue: '凭证总体用量' })}
        headingLevel="h3"
        hint={
          <span className={styles.quotaSummaryMeta}>
            <span>{t('accounts.detail_usage_time_range', { defaultValue: '统计时间范围' })}</span>
            <strong>
              {history
                ? `${formatTime(history.firstSeenMs)} — ${formatTime(history.lastSeenMs)}`
                : t('accounts.detail_usage_time_empty', { defaultValue: '暂无使用时间范围' })}
            </strong>
          </span>
        }
        metaActions={
          <Button
            variant="secondary"
            size="xs"
            onClick={onRefreshHistory}
            disabled={!historyAvailable || historyRefreshing}
            loading={historyRefreshing}
            title={!historyAvailable ? t('accounts.history_unavailable') : undefined}
          >
            {!historyRefreshing ? <IconRefreshCw size={13} /> : null}
            {t('accounts.refresh_history')}
          </Button>
        }
        dataAttributes={{ 'data-account-quota-usage-summary': 'true' }}
      >
        <div className={styles.quotaSummaryMetrics} data-account-quota-metrics="true">
          <MetricCell
            icon={<IconChartLine size={15} />}
            tone="blue"
            label={t('accounts.detail_total_requests')}
            value={history ? formatCompactNumber(history.totalRequests) : '-'}
            valueTitle={history ? formatNumber(history.totalRequests) : undefined}
          />
          <MetricCell
            icon={<IconBinary size={15} />}
            tone="teal"
            label={t('accounts.detail_total_tokens')}
            value={history ? formatCompactNumber(history.totalTokens) : '-'}
            valueTitle={history ? formatNumber(history.totalTokens) : undefined}
          />
          <MetricCell
            icon={<IconDollarSign size={15} />}
            tone="amber"
            label={t('accounts.detail_total_cost')}
            value={history?.totalCost != null ? formatUsd(history.totalCost) : '-'}
            valueTitle={history?.totalCost != null ? formatUsd(history.totalCost) : undefined}
          />
          <MetricCell
            icon={<IconCheck size={15} />}
            tone="green"
            label={t('accounts.detail_success_rate')}
            value={formatPercent(history?.successRate, 2)}
          />
        </div>
      </DrawerSectionCard>

      {windowUsageError ? (
        <DrawerNotice tone="danger" role="alert">
          {windowUsageError}
        </DrawerNotice>
      ) : null}

      {standardWindows.length > 0 || allWindows.length === 0 ? (
        <DrawerSectionCard
          icon={<IconDatabaseZap size={15} />}
          title={t('accounts.detail_quota_standard_title', { defaultValue: '标准额度' })}
          headingLevel="h3"
          hint={t('accounts.detail_quota_standard_desc', {
            defaultValue: '账号级配额；窗口边界可用时提供区间统计。',
          })}
          dataAttributes={{ 'data-quota-window-group': 'standard' }}
        >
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
            <DrawerEmptyBox>{t('accounts.detail_no_quota_windows')}</DrawerEmptyBox>
          )}
        </DrawerSectionCard>
      ) : null}

      {modelWindows.length > 0 ? (
        <DrawerSectionCard
          icon={<IconModelCluster size={15} />}
          title={t('accounts.detail_quota_model_title', { defaultValue: '模型额度' })}
          headingLevel="h3"
          hint={t('accounts.detail_quota_model_desc', {
            defaultValue: '模型范围配额；窗口边界可用时提供区间统计。',
          })}
          dataAttributes={{ 'data-quota-window-group': 'model' }}
        >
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
        </DrawerSectionCard>
      ) : null}

      {otherQuotaItems.length > 0 ? (
        <DrawerSectionCard
          icon={<IconDollarSign size={15} />}
          title={t('accounts.detail_quota_other_items', { defaultValue: '其他额度项' })}
          headingLevel="h3"
          hint={t('accounts.detail_quota_other_items_desc', {
            defaultValue: '金额、产品及其他不属于已识别标准或模型窗口的额度。',
          })}
          dataAttributes={{ 'data-quota-window-group': 'other' }}
        >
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
        </DrawerSectionCard>
      ) : null}

      {shouldShowResetRecords ? (
        <DrawerSectionCard
          id="quota-reset-records"
          icon={<IconRefreshCw size={15} />}
          title={t('accounts.detail_quota_reset_records', { defaultValue: '重置记录' })}
          headingLevel="h3"
          hint={t(isClaude ? 'claude_reset.card_subtitle' : 'codex_quota.reset_credits_card_subtitle')}
          metaActions={
            <div className={styles.quotaResetHeaderActions}>
              {resetCount !== null ? (
                <div className={styles.quotaResetCount} data-quota-reset-count="true">
                  <span>{t('codex_quota.reset_credits_available_label')}</span>
                  <strong>{resetCount}</strong>
                  <span className={styles.quotaResetCountUnit}>
                    {t('codex_quota.reset_credits_unit')}
                  </span>
                </div>
              ) : null}
              {isClaude ? claudeResetControl : <Button
                variant="secondary"
                size="xs"
                className={styles.quotaResetAction}
                data-quota-reset-action="true"
                onClick={() => onResetQuota()}
                disabled={resetQuotaDisabled}
              >
                <IconRefreshCw size={13} />
                {t('codex_quota.reset_action_button')}
              </Button>}
            </div>
          }
          dataAttributes={{
            'data-account-quota-evidence': 'true',
            'data-account-quota-reset-records': 'true',
            'data-account-detail-anchor': 'reset-records',
            ...(isClaude ? { 'data-account-claude-reset': 'true' } : {}),
          }}
        >
          <div className={styles.quotaResetCard} data-quota-evidence-panel="reset">
            {resetCount === 0 ? (
              <div className={styles.quotaResetAvailabilityNote} role="status">
                {t(isClaude ? 'claude_reset.empty' : 'codex_quota.reset_credits_unavailable_label')}
              </div>
            ) : null}
            {resetCreditExpiries.length > 0 ? (
              <div className={styles.quotaResetExpirySection}>
                <span className={styles.quotaResetExpiryLabel}>
                  {t('codex_quota.reset_credits_expected_expiry_label')}
                </span>
                <div className={styles.quotaResetExpiryList}>
                  {isClaude ? resetCreditExpiries.map((item, index) => (
                    <div key={`${item.id}:${item.expiresAtMs}`} className={styles.quotaResetExpiryItem}>
                      <span>{item.label ?? t('codex_quota.reset_credit_expiry_item', { index: index + 1 })}</span>
                      <strong data-quota-reset-credit-expiry={item.id}>
                        {t('codex_quota.reset_credit_expiry_remaining_days', {
                          days: getQuotaResetRemainingDays(item.expiresAtMs, nowMs) ?? 0,
                        })}{' '}
                        · {formatQuotaResetTimestamp(item.expiresAtMs, i18n.language)}
                      </strong>
                    </div>
                  )) : detailView.quota.resetCreditExpiries.map((item, index) => {
                    const itemLabel =
                      item.title?.trim() ||
                      t('codex_quota.reset_credit_expiry_item', { index: index + 1 });
                    const remainingText = t('codex_quota.reset_credit_expiry_remaining_days', {
                      days: getQuotaResetRemainingDays(item.expiresAtMs, nowMs) ?? 0,
                    });
                    const formattedTimestamp = formatQuotaResetTimestamp(
                      item.expiresAtMs,
                      i18n.language
                    );
                    const expiryLabel = `${remainingText} · ${formattedTimestamp}`;
                    const showFefoBadge =
                      index === 0 &&
                      (detailView.quota.resetCreditExpiries.length > 1 ||
                        isTruncatedResetCreditList);

                    const rowContent = (
                      <>
                        <span className={styles.quotaResetExpiryLabelGroup}>
                          <span className={styles.quotaResetExpiryItemName}>{itemLabel}</span>
                          {showFefoBadge ? (
                            <span
                              className={styles.quotaResetFefoTag}
                              data-quota-reset-fefo-tag="true"
                            >
                              {isTruncatedResetCreditList
                                ? t('codex_quota.reset_card_earliest_observed_badge')
                                : t('codex_quota.reset_credit_fefo_soonest')}
                            </span>
                          ) : null}
                        </span>
                        <strong data-quota-reset-credit-expiry={item.id}>{expiryLabel}</strong>
                      </>
                    );

                    return (
                      <button
                        key={`${item.id}:${item.expiresAtMs}`}
                        type="button"
                        disabled={resetQuotaDisabled}
                        className={`${styles.quotaResetExpiryItem} ${styles.quotaResetExpiryItemInteractive}`}
                        data-quota-reset-credit-id={item.id}
                        aria-label={t('codex_quota.reset_credit_click_aria', {
                          label: itemLabel,
                          expiry: expiryLabel,
                        })}
                        onClick={() => {
                          if (!resetQuotaDisabled) {
                            onResetQuota(item.id);
                          }
                        }}
                      >
                        {rowContent}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {detailView.quota.cooldown ? (
              <div className={styles.quotaResetCooldown}>
                <span>{t('accounts.detail_cooldown')}</span>
                <strong data-quota-cooldown-recover-at="true">
                  {formatQuotaResetTimestamp(detailView.quota.cooldown.recoverAtMs, i18n.language)}
                </strong>
              </div>
            ) : null}
          </div>
        </DrawerSectionCard>
      ) : null}
    </div>
  );
}
