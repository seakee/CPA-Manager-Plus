import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { IconInfo, IconRefreshCw, IconTriangleAlert } from '@/components/ui/icons';
import { Modal } from '@/components/ui/Modal';
import type { CodexConsumableResetCredit, CodexResetConsumeStatePhase } from '@/types';
import { formatCodexResetCreditShortId } from '@/utils/quota/resetCredits';
import {
  formatQuotaResetTimestamp,
  getQuotaResetRemainingDays,
} from '../../model/accountsPagePresentation';
import styles from '../../AccountsPage.module.scss';

export type CodexResetCreditModalNotice =
  | { kind: 'preferred_unavailable'; creditId: string }
  | { kind: 'revalidation_invalidated'; creditId: string }
  | { kind: 'refresh_failed'; message: string }
  | { kind: 'verify_still_unknown'; message?: string }
  | { kind: 'verify_still_available' }
  | { kind: 'verify_target_redeeming' };

export type CodexResetUnknownOutcomeStatus =
  | 'still_available_unverified'
  | 'target_redeeming'
  | 'unresolved_unknown';

export interface CodexResetCreditModalProps {
  open: boolean;
  phase: Exclude<CodexResetConsumeStatePhase, 'idle' | 'verifying'>;
  accountName: string;
  availableCount: number | null;
  candidates: readonly CodexConsumableResetCredit[];
  selectedCreditId: string | null;
  redeemRequestId: string | null;
  isListTruncated: boolean;
  refreshing: boolean;
  notice?: CodexResetCreditModalNotice | null;
  unknownOutcomeStatus?: CodexResetUnknownOutcomeStatus | null;
  unknownOutcomeTargetCreditId?: string | null;
  unknownOutcomeRedeemRequestId?: string | null;
  unknownOutcomeReason?: string | null;
  onSelectCredit: (creditId: string) => void;
  onRefreshDetails: () => void;
  onConfirm: () => void;
  onVerifyLiveStatus: () => void;
  onRetrySameIntent?: () => void;
  onClose: () => void;
}

export function CodexResetCreditModal({
  open,
  phase,
  accountName,
  availableCount,
  candidates,
  selectedCreditId,
  redeemRequestId,
  isListTruncated,
  refreshing,
  notice,
  unknownOutcomeStatus,
  unknownOutcomeTargetCreditId,
  unknownOutcomeRedeemRequestId,
  unknownOutcomeReason,
  onSelectCredit,
  onRefreshDetails,
  onConfirm,
  onVerifyLiveStatus,
  onRetrySameIntent,
  onClose,
}: CodexResetCreditModalProps) {
  const { t, i18n } = useTranslation();
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isLockedPhase =
    phase === 'revalidating' || phase === 'consuming' || phase === 'reconciling' || refreshing;
  const isOutcomeUnknownView =
    phase === 'outcome_unknown' ||
    Boolean(unknownOutcomeTargetCreditId && unknownOutcomeRedeemRequestId);
  const effectiveUnknownStatus: CodexResetUnknownOutcomeStatus =
    unknownOutcomeStatus ?? 'unresolved_unknown';

  const earliestCredit = candidates[0] ?? null;
  const selectedIndex = candidates.findIndex((credit) => credit.id === selectedCreditId);
  const selectedCredit = selectedIndex >= 0 ? candidates[selectedIndex] : null;
  const isNonFefoSelection =
    !isOutcomeUnknownView &&
    earliestCredit !== null &&
    selectedCredit !== null &&
    selectedCredit.expiresAtMs > earliestCredit.expiresAtMs;
  const formatExpiryWithRemaining = (expiresAtMs: number): string => {
    const formattedDate = formatQuotaResetTimestamp(expiresAtMs, i18n.language);
    const remainingDays = getQuotaResetRemainingDays(expiresAtMs);
    if (remainingDays === null) {
      return formattedDate;
    }
    return `${t('codex_quota.reset_credit_expiry_remaining_days', { days: remainingDays })} · ${formattedDate}`;
  };

  const resolveCardLabel = (credit: CodexConsumableResetCredit, index: number): string =>
    credit.title?.trim() || t('codex_quota.reset_credit_expiry_item', { index: index + 1 });
  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (isLockedPhase || candidates.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % candidates.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + candidates.length) % candidates.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = candidates.length - 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      onSelectCredit(candidates[nextIndex].id);
      radioRefs.current[nextIndex]?.focus();
    }
  };

  const modalTitle = isOutcomeUnknownView
    ? t('codex_quota.reset_unknown_modal_title')
    : t('codex_quota.reset_confirm_title');

  const verifiedCount = availableCount ?? candidates.length;
  const unknownCreditId = unknownOutcomeTargetCreditId ?? selectedCreditId;
  const unknownRedeemId = unknownOutcomeRedeemRequestId ?? redeemRequestId;
  const showRetrySameButton =
    effectiveUnknownStatus === 'still_available_unverified' &&
    Boolean(unknownCreditId && unknownRedeemId && onRetrySameIntent);

  const unknownOutcomeDescription =
    effectiveUnknownStatus === 'target_redeeming'
      ? t('codex_quota.reset_unknown_modal_redeeming_description')
      : effectiveUnknownStatus === 'still_available_unverified'
        ? t('codex_quota.reset_unknown_modal_still_available_description')
        : t('codex_quota.reset_unknown_modal_description');

  const phaseProgressMessage =
    phase === 'revalidating'
      ? t('codex_quota.reset_phase_revalidating')
      : phase === 'consuming'
        ? t('codex_quota.reset_phase_consuming')
        : phase === 'reconciling'
          ? t('codex_quota.reset_phase_reconciling')
          : null;

  const footer = isOutcomeUnknownView ? (
    <div className={styles.codexResetModalFooter}>
      <div className={styles.codexResetModalFooterActions}>
        <Button
          variant="secondary"
          size="sm"
          disabled={isLockedPhase}
          data-codex-reset-unknown-close="true"
          onClick={onClose}
        >
          {t('common.close')}
        </Button>
        {showRetrySameButton ? (
          <Button
            variant="secondary"
            size="sm"
            loading={isLockedPhase && !refreshing}
            disabled={isLockedPhase || phase !== 'outcome_unknown'}
            data-codex-reset-retry-same="true"
            onClick={onRetrySameIntent}
          >
            {t('codex_quota.reset_unknown_retry_same_button')}
          </Button>
        ) : null}
        <Button
          variant="primary"
          size="sm"
          loading={refreshing}
          disabled={isLockedPhase}
          data-codex-reset-verify-live="true"
          onClick={onVerifyLiveStatus}
        >
          {t('codex_quota.reset_unknown_verify_button')}
        </Button>
      </div>
    </div>
  ) : (
    <div className={styles.codexResetModalFooter}>
      {selectedCredit ? (
        <div
          className={styles.codexResetModalTargetSummary}
          data-codex-reset-target-summary="true"
        >
          {t('codex_quota.reset_modal_target_summary', {
            label: resolveCardLabel(selectedCredit, selectedIndex),
            creditId: formatCodexResetCreditShortId(selectedCredit.id),
            expiry: formatQuotaResetTimestamp(selectedCredit.expiresAtMs, i18n.language),
          })}
        </div>
      ) : null}
      <div className={styles.codexResetModalFooterActions}>
        <Button
          variant="secondary"
          size="sm"
          disabled={isLockedPhase}
          data-codex-reset-cancel="true"
          onClick={onClose}
        >
          {t('common.cancel')}
        </Button>
        <Button
          variant="primary"
          size="sm"
          loading={isLockedPhase && !refreshing}
          disabled={isLockedPhase || !selectedCredit}
          data-codex-reset-confirm="true"
          onClick={onConfirm}
        >
          {t('codex_quota.reset_modal_confirm_button')}
        </Button>
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      closeDisabled={isLockedPhase}
      title={modalTitle}
      width={560}
      className={styles.codexResetModal}
      footer={footer}
    >
      {isOutcomeUnknownView ? (
        <div
          className={styles.codexResetModalBody}
          data-codex-reset-modal-open={open ? 'true' : 'false'}
          data-codex-reset-unknown-panel="true"
          data-codex-reset-unknown-status={effectiveUnknownStatus}
        >
          <div className={styles.codexResetUnknownAlert} role="alert">
            <div className={styles.codexResetBannerHeader}>
              <IconTriangleAlert size={16} aria-hidden="true" />
              <strong>{accountName}</strong>
            </div>
            <p className={styles.codexResetBannerText}>{unknownOutcomeDescription}</p>
            <dl className={styles.codexResetUnknownMeta}>
              <div className={styles.codexResetUnknownMetaRow}>
                <dt>{t('codex_quota.reset_unknown_target_credit')}</dt>
                <dd
                  className={styles.codexResetMonoValue}
                  data-codex-reset-unknown-credit-id={unknownCreditId ?? ''}
                >
                  {unknownCreditId || '-'}
                </dd>
              </div>
              <div className={styles.codexResetUnknownMetaRow}>
                <dt>{t('codex_quota.reset_unknown_redeem_request_id')}</dt>
                <dd
                  className={styles.codexResetMonoValue}
                  data-codex-reset-unknown-redeem-id={unknownRedeemId ?? ''}
                >
                  {unknownRedeemId || '-'}
                </dd>
              </div>
            </dl>
            {unknownOutcomeReason ? (
              <p className={styles.codexResetBannerHint}>{unknownOutcomeReason}</p>
            ) : null}
          </div>

          {notice?.kind === 'verify_still_unknown' ? (
            <div
              className={styles.codexResetWarningBanner}
              role="alert"
              data-codex-reset-notice="verify_still_unknown"
            >
              <IconTriangleAlert size={15} aria-hidden="true" />
              <span>
                {notice.message || t('codex_quota.reset_unknown_verify_still_unresolved')}
              </span>
            </div>
          ) : null}

          {notice?.kind === 'verify_still_available' ? (
            <div
              className={styles.codexResetWarningBanner}
              role="status"
              data-codex-reset-notice="verify_still_available"
            >
              <IconTriangleAlert size={15} aria-hidden="true" />
              <span>{t('codex_quota.reset_unknown_verify_still_available')}</span>
            </div>
          ) : null}

          {notice?.kind === 'verify_target_redeeming' ? (
            <div
              className={styles.codexResetInfoBanner}
              role="status"
              data-codex-reset-notice="verify_target_redeeming"
            >
              <IconInfo size={15} aria-hidden="true" />
              <span>{t('codex_quota.reset_unknown_verify_target_redeeming')}</span>
            </div>
          ) : null}

          {phaseProgressMessage ? (
            <div
              className={styles.codexResetPhaseBanner}
              role="status"
              aria-live="polite"
              data-codex-reset-phase={phase}
            >
              <span>{phaseProgressMessage}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className={styles.codexResetModalBody}
          data-codex-reset-modal-open={open ? 'true' : 'false'}
        >
          <div className={styles.codexResetSummaryHeader}>
            <div className={styles.codexResetSummaryIdentity}>
              <div className={styles.codexResetSummaryTitleRow}>
                <strong className={styles.codexResetAccountName}>{accountName}</strong>
                <span className={styles.codexResetLiveBadge}>
                  {t('codex_quota.reset_modal_live_verified')}
                </span>
              </div>
              <span className={styles.codexResetSummaryCount}>
                {t('codex_quota.reset_modal_available_summary', { count: verifiedCount })}
              </span>
            </div>
            <Button
              variant="secondary"
              size="xs"
              loading={refreshing}
              disabled={isLockedPhase}
              data-codex-reset-refresh="true"
              onClick={onRefreshDetails}
            >
              <IconRefreshCw size={12} aria-hidden="true" />
              {t('codex_quota.reset_modal_refresh_details')}
            </Button>
          </div>

          {isListTruncated && availableCount !== null ? (
            <div
              className={styles.codexResetInfoBanner}
              role="status"
              data-codex-reset-truncated-notice="true"
            >
              <IconInfo size={15} aria-hidden="true" />
              <span>
                {t('codex_quota.reset_modal_truncated_notice', {
                  total: availableCount,
                  shown: candidates.length,
                })}
              </span>
            </div>
          ) : null}

          {notice?.kind === 'preferred_unavailable' ? (
            <div
              className={styles.codexResetWarningBanner}
              role="status"
              data-codex-reset-notice="preferred_unavailable"
            >
              <IconTriangleAlert size={15} aria-hidden="true" />
              <span>
                {t('codex_quota.reset_modal_preferred_unavailable', {
                  creditId: formatCodexResetCreditShortId(notice.creditId),
                })}
              </span>
            </div>
          ) : null}

          {notice?.kind === 'revalidation_invalidated' ? (
            <div
              className={styles.codexResetWarningBanner}
              role="alert"
              data-codex-reset-notice="revalidation_invalidated"
            >
              <IconTriangleAlert size={15} aria-hidden="true" />
              <span>
                {t('codex_quota.reset_modal_revalidation_invalidated', {
                  creditId: formatCodexResetCreditShortId(notice.creditId),
                })}
              </span>
            </div>
          ) : null}

          {notice?.kind === 'refresh_failed' ? (
            <div
              className={styles.codexResetDangerBanner}
              role="alert"
              data-codex-reset-notice="refresh_failed"
            >
              <IconTriangleAlert size={15} aria-hidden="true" />
              <span>{notice.message}</span>
            </div>
          ) : null}

          <div
            className={styles.codexResetCardList}
            role="radiogroup"
            aria-label={t('codex_quota.reset_modal_select_label')}
            data-codex-reset-radiogroup="true"
          >
            {candidates.map((credit, index) => {
              const isSelected = credit.id === selectedCreditId;
              const isEarliest = index === 0;
              const cardLabel = resolveCardLabel(credit, index);
              return (
                <button
                  key={credit.id}
                  ref={(element) => {
                    radioRefs.current[index] = element;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={isLockedPhase}
                  tabIndex={isSelected || (!selectedCredit && isEarliest) ? 0 : -1}
                  className={`${styles.codexResetCardOption} ${
                    isSelected ? styles.codexResetCardOptionSelected : ''
                  }`}
                  data-codex-reset-credit-option={credit.id}
                  onClick={() => onSelectCredit(credit.id)}
                  onKeyDown={(event) => handleRadioKeyDown(event, index)}
                >
                  <span
                    className={`${styles.codexResetRadioDot} ${
                      isSelected ? styles.codexResetRadioDotSelected : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span className={styles.codexResetCardContent}>
                    <span className={styles.codexResetCardTopRow}>
                      <span className={styles.codexResetCardTitleGroup}>
                        <span className={styles.codexResetCardTitle}>{cardLabel}</span>
                        {isEarliest ? (
                          <span
                            className={styles.codexResetFefoBadge}
                            data-codex-reset-fefo-badge="true"
                            data-codex-reset-earliest-observed={isListTruncated ? 'true' : 'false'}
                          >
                            {isListTruncated
                              ? t('codex_quota.reset_card_earliest_observed_badge')
                              : t('codex_quota.reset_modal_recommended_fefo')}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={styles.codexResetCardIdChip}
                        title={credit.id}
                        data-codex-reset-credit-id-chip={credit.id}
                      >
                        {formatCodexResetCreditShortId(credit.id)}
                      </span>
                    </span>
                    {credit.description ? (
                      <span className={styles.codexResetCardDesc}>{credit.description}</span>
                    ) : null}
                    <span className={styles.codexResetCardMetaRow}>
                      <span className={styles.codexResetCardMetaItem}>
                        {t('codex_quota.reset_modal_expires_at', {
                          time: formatExpiryWithRemaining(credit.expiresAtMs),
                        })}
                      </span>
                      {credit.grantedAtMs !== null ? (
                        <span className={styles.codexResetCardMetaMuted}>
                          {t('codex_quota.reset_modal_granted_at', {
                            time: formatQuotaResetTimestamp(credit.grantedAtMs, i18n.language),
                          })}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {isNonFefoSelection && earliestCredit ? (
            <div
              className={styles.codexResetNonFefoBanner}
              role="alert"
              data-codex-reset-non-fefo-warning="true"
            >
              <div className={styles.codexResetBannerHeader}>
                <IconTriangleAlert size={15} aria-hidden="true" />
                <strong>{t('codex_quota.reset_modal_non_fefo_warning_title')}</strong>
              </div>
              <p className={styles.codexResetBannerText}>
                {t('codex_quota.reset_modal_non_fefo_warning_body', {
                  earliestId: formatCodexResetCreditShortId(earliestCredit.id),
                  earliestExpiry: formatQuotaResetTimestamp(
                    earliestCredit.expiresAtMs,
                    i18n.language
                  ),
                })}
              </p>
            </div>
          ) : null}

          {phaseProgressMessage ? (
            <div
              className={styles.codexResetPhaseBanner}
              role="status"
              aria-live="polite"
              data-codex-reset-phase={phase}
            >
              <span>{phaseProgressMessage}</span>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
