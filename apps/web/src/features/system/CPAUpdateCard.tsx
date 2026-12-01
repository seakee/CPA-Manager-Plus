import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { SegmentedTabs } from '@/components/ui/SegmentedTabs';
import {
  IconArrowUpFromLine,
  IconCheck,
  IconChevronRight,
  IconInfo,
  IconModelCluster,
  IconRefreshCw,
  IconTriangleAlert,
} from '@/components/ui/icons';
import { formatDateTime } from '@/utils/format';
import { CPA_UPDATE_MAX_UPLOAD_BYTES, isValidHttpsCDNPrefix } from './cpaUpdateApi';
import type { CPAUpdateIntent, CPAUpdateRecordSnapshot } from './cpaUpdateIntentStorage';
import type { CPAUpdateFlow } from './useCPAUpdateFlow';
import styles from './ManagerUpdatePage.module.scss';

type Confirmation = {
  kind: 'update_now' | 'activate' | 'retry_activate' | 'forget' | 'adopt_baseline';
  scope: string;
  intent: CPAUpdateIntent | null;
  record: CPAUpdateRecordSnapshot | null;
  targetVersion?: string;
  sourceMode?: 'github' | 'cdn' | 'upload';
  cdnPrefix?: string;
  uploadFile?: File | null;
};

export function CPAUpdateCard({
  flow,
  disabledByRecovery = false,
  hideHeaderCheck = false,
}: {
  flow: CPAUpdateFlow;
  disabledByRecovery?: boolean;
  hideHeaderCheck?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [sourceMode, setSourceMode] = useState<'github' | 'cdn' | 'upload'>('github');
  const [cdnPrefix, setCdnPrefix] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [dismissedTerminalKey, setDismissedTerminalKey] = useState<string | null>(null);
  const { status, intent } = flow;
  const isUploadPrepare = intent?.phase === 'prepare' && intent?.source_mode === 'upload';
  const unknownPrepareSource = intent?.phase === 'prepare' && intent?.source_mode === undefined;
  const external = status?.mode === 'external';
  const checkedAt = status?.last_success_at ? new Date(status.last_success_at) : null;
  const checkedTime =
    checkedAt && Number.isFinite(checkedAt.getTime()) && checkedAt.getUTCFullYear() > 1
      ? formatDateTime(checkedAt, i18n.language)
      : '';
  const state = !flow.available
    ? 'unavailable'
    : !flow.initialized
      ? 'loading'
      : flow.statusError
        ? 'status_unavailable'
        : external
          ? 'managed_externally'
          : status?.state || 'status_unavailable';
  const isStreamingFlow =
    !external && !!intent && ['submitting', 'accepted', 'running'].includes(flow.stage);
  const isActiveInPage = !flow.recoveredSession && isStreamingFlow;
  const isRecoveryState =
    flow.recoveredSession ||
    ['recovering', 'outcome_unknown', 'not_found', 'context_changed'].includes(flow.stage) ||
    !!flow.storageError;
  const terminalCompleted = flow.stage === 'succeeded' || flow.stage === 'already_applied';
  const completionKey = terminalCompleted
    ? `${flow.scope}:${flow.stage}:${intent?.target_version ?? status?.current_version ?? ''}`
    : null;
  const showCompletedBanner =
    !external && terminalCompleted && completionKey !== dismissedTerminalKey;
  const showFlow = !!intent && !external && !terminalCompleted;

  const trimmedPrefix = cdnPrefix.trim();
  const cdnPrefixValid = isValidHttpsCDNPrefix(trimmedPrefix);
  const showCdnError = sourceMode === 'cdn' && trimmedPrefix.length > 0 && !cdnPrefixValid;
  const uploadErrorKey = !uploadFile
    ? null
    : !Number.isFinite(uploadFile.size) || uploadFile.size <= 0
      ? 'cpa_updates.upload_file_empty'
      : uploadFile.size > CPA_UPDATE_MAX_UPLOAD_BYTES
        ? 'cpa_updates.upload_file_too_large'
        : null;
  const prepareBlockedBySource =
    (sourceMode === 'cdn' && !cdnPrefixValid) ||
    (sourceMode === 'upload' && (!uploadFile || !!uploadErrorKey));

  const confirm = (kind: Confirmation['kind']) => {
    if (disabledByRecovery && kind !== 'forget') return;
    setConfirmation({
      kind,
      scope: flow.scope,
      intent,
      record: flow.recoveryRecord,
      targetVersion: status?.target_version ?? intent?.target_version ?? '',
      sourceMode,
      cdnPrefix: trimmedPrefix,
      uploadFile,
    });
  };
  const activeConfirmation = confirmation?.scope === flow.scope ? confirmation : null;
  const forgetting = activeConfirmation?.kind === 'forget';
  const adoptingBaseline = activeConfirmation?.kind === 'adopt_baseline';
  const updatingNow = activeConfirmation?.kind === 'update_now';
  const confirmationAllowed =
    activeConfirmation?.kind === 'update_now'
      ? flow.canPrepare &&
        !disabledByRecovery &&
        status?.state === 'update_available' &&
        status?.target_version === activeConfirmation.targetVersion
      : activeConfirmation?.kind === 'activate'
        ? flow.canActivate && !disabledByRecovery
        : activeConfirmation?.kind === 'retry_activate'
          ? flow.canRetry && !disabledByRecovery
          : activeConfirmation?.kind === 'adopt_baseline'
            ? !flow.busy && !!status?.baseline?.adopt_baseline_available && !disabledByRecovery
            : !flow.busy && !!activeConfirmation?.record;

  const confirmAction = () => {
    if (!activeConfirmation || !confirmationAllowed) return;
    setConfirmation(null);
    if (activeConfirmation.kind === 'update_now') {
      if (activeConfirmation.sourceMode === 'upload') {
        if (activeConfirmation.uploadFile) {
          setUploadFile(null);
          void flow.prepareUpload(activeConfirmation.uploadFile, { autoActivate: true });
        }
        return;
      }
      if (activeConfirmation.sourceMode === 'cdn' && activeConfirmation.cdnPrefix) {
        void flow.prepare({
          sourceMode: 'cdn',
          cdnPrefix: activeConfirmation.cdnPrefix,
          autoActivate: true,
        });
        return;
      }
      void flow.prepare({ autoActivate: true });
      return;
    }
    if (activeConfirmation.kind === 'adopt_baseline') {
      void flow.adoptBaseline?.();
      return;
    }
    if (activeConfirmation.kind === 'forget') {
      if (activeConfirmation.record) void flow.forget(activeConfirmation.record);
    } else if (activeConfirmation.intent) {
      if (activeConfirmation.kind === 'activate') void flow.activate(activeConfirmation.intent);
      else void flow.retry(activeConfirmation.intent);
    }
  };

  const recoveryGuide = (() => {
    if (external) return null;
    if (flow.statusError && !flow.unresolved) {
      return {
        tone: 'is-warning' as const,
        title: t('cpa_updates.recovery_title_attention'),
        text: t('cpa_updates.recovery_guide_status_error'),
      };
    }
    if (!intent || !flow.unresolved) return null;
    switch (flow.stage) {
      case 'recovering':
        return {
          tone: 'is-info' as const,
          title: t('cpa_updates.recovery_title_running'),
          text: t('cpa_updates.flow.recovering'),
        };
      case 'outcome_unknown':
        return {
          tone: 'is-warning' as const,
          title: t('cpa_updates.recovery_title_outcome_unknown'),
          text: `${t('cpa_updates.flow.outcome_unknown')} ${t('cpa_updates.recovery_guide_outcome_unknown')}`,
        };
      case 'not_found':
        return {
          tone: 'is-warning' as const,
          title: t('cpa_updates.recovery_title_not_found'),
          text: `${t('cpa_updates.flow.not_found')} ${t(
            isUploadPrepare
              ? 'cpa_updates.recovery_guide_not_found_upload'
              : unknownPrepareSource
                ? 'cpa_updates.recovery_guide_not_found_unknown_source'
                : 'cpa_updates.recovery_guide_not_found'
          )}`,
        };
      case 'context_changed':
        return {
          tone: 'is-danger' as const,
          title: t('cpa_updates.recovery_title_context_changed'),
          text: t('cpa_updates.recovery_guide_context_changed'),
        };
      default:
        return null;
    }
  })();

  const prioritizeRequery =
    flow.stage === 'outcome_unknown' ||
    (flow.statusError && !flow.canRetry && !flow.canActivate);

  const showPrepareProgress =
    showFlow &&
    intent?.phase === 'prepare' &&
    ['submitting', 'accepted', 'running'].includes(flow.stage);
  const progressReceived = flow.prepareProgress?.receivedBytes ?? 0;
  const progressTotal = flow.prepareProgress?.totalBytes ?? 0;
  const progressPercent =
    progressTotal > 0 ? Math.min(100, Math.round((progressReceived / progressTotal) * 100)) : null;
  const progressPhaseKey =
    flow.prepareProgress?.phase &&
    ['resolving', 'downloading', 'uploading', 'verifying', 'staging'].includes(
      flow.prepareProgress.phase
    )
      ? `cpa_updates.progress_${flow.prepareProgress.phase}`
      : 'cpa_updates.progress_downloading';

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = event.target.files?.[0] ?? null;
    setUploadFile(picked);
    try {
      event.target.value = '';
    } catch {
      // Ignore read-only synthetic event targets in tests.
    }
  };

  const handleStartOneClickUpdate = () => {
    if (disabledByRecovery || !flow.canPrepare || prepareBlockedBySource) return;
    confirm('update_now');
  };

  const actionableCPAStale = Boolean(
    status?.stale &&
      status.state !== 'unknown_version' &&
      (status.state !== 'never_checked' || Boolean(checkedTime))
  );
  const hasWarning = Boolean(
    !external &&
      (flow.statusError ||
        status?.last_error ||
        actionableCPAStale ||
        flow.storageError ||
        ['outcome_unknown', 'not_found', 'context_changed', 'confirmed_failed'].includes(
          flow.stage
        ))
  );
  const pillTone = external
    ? 'is-neutral'
    : flow.stage === 'context_changed' || flow.stage === 'confirmed_failed'
      ? 'is-danger'
      : hasWarning
        ? 'is-warning'
        : isStreamingFlow
          ? 'is-info'
          : flow.stage === 'prepared'
            ? 'is-info'
            : state === 'update_available'
              ? 'is-info'
              : state === 'up_to_date'
                ? 'is-success'
                : 'is-neutral';
  const pillLabel = external
    ? t('cpa_updates.managed_externally')
    : hasWarning
      ? t('manager_updates.badge_attention')
      : isStreamingFlow
        ? t('manager_updates.badge_updating')
        : flow.stage === 'prepared'
          ? t('manager_updates.badge_staged_ready')
          : state === 'update_available'
            ? t('manager_updates.available_badge')
            : state === 'up_to_date'
              ? t('manager_updates.badge_latest')
              : state === 'ahead_of_stable'
                ? t('manager_updates.badge_ahead')
                : t('manager_updates.badge_pending');

  const showUpdateCallout =
    !external && status?.state === 'update_available' && !flow.unresolved;
  const showPreparedCallout = !external && showFlow && flow.stage === 'prepared';
  const showAdoptBaselineBtn =
    !external && Boolean(status?.baseline?.adopt_baseline_available) && !flow.unresolved;
  const showRetryBtn =
    !external &&
    flow.stage === 'not_found' &&
    Boolean(intent) &&
    !isUploadPrepare &&
    !unknownPrepareSource;
  const showRequeryBtn =
    (isRecoveryState && (flow.unresolved || Boolean(flow.storageError))) || flow.statusError;
  const showCheckWarning =
    !external &&
    !flow.storageError &&
    !recoveryGuide &&
    !flow.unresolved &&
    Boolean(status && (status.last_error || actionableCPAStale));
  const showBaselineHint = !external && Boolean(status?.baseline?.baseline_upgrade_available);
  const inlineForgetInBanner = Boolean(
    recoveryGuide && flow.stage === 'context_changed' && flow.recoveryRecord
  );
  const showDangerZone =
    !inlineForgetInBanner && ((flow.unresolved && !isActiveInPage) || Boolean(flow.storageError));
  const hasInsetContent = Boolean(
    isStreamingFlow ||
      showPreparedCallout ||
      showUpdateCallout ||
      showCompletedBanner ||
      recoveryGuide ||
      (flow.stage === 'context_changed' && !showFlow) ||
      (showFlow && flow.stage === 'confirmed_failed') ||
      showCheckWarning ||
      flow.storageError ||
      showBaselineHint ||
      flow.baselineAdoptedVersion ||
      flow.baselineErrorCode ||
      showDangerZone
  );

  const currentVer = status?.current_version || t('dashboard.version_unknown');
  const transitionTarget =
    (isStreamingFlow || showPreparedCallout ? intent?.target_version : undefined) ||
    (showUpdateCallout ? status?.target_version : undefined) ||
    '';
  const showTransitionArrow = Boolean(
    transitionTarget && status?.current_version && transitionTarget !== status.current_version
  );

  const standaloneMetaSuffix =
    !hideHeaderCheck && !external && flow.available && flow.initialized
      ? ` · ${
          checkedTime
            ? t('manager_updates.last_checked', { time: checkedTime })
            : t('manager_updates.not_checked')
        }`
      : '';

  const suppressStateInSubtitle = Boolean(
    isStreamingFlow || flow.unresolved || flow.storageError || flow.statusError
  );
  const plaqueSubtitleText = !status
    ? `${t('cpa_updates.' + state)}${standaloneMetaSuffix}`
    : external
      ? `${t('cpa_updates.external')} · ${t('cpa_updates.managed_externally')} — ${t('cpa_updates.external_hint')}`
      : suppressStateInSubtitle
        ? `${t('cpa_updates.embedded')} · ${t('manager_updates.stable')}${standaloneMetaSuffix}`
        : `${t('cpa_updates.embedded')} · ${t('manager_updates.stable')} · ${t('cpa_updates.' + state)}${standaloneMetaSuffix}`;

  const liveStepLabel =
    intent?.phase === 'activate'
      ? t('cpa_updates.recovery_guide_running_activate')
      : flow.recoveredSession
        ? t(
            isUploadPrepare
              ? 'cpa_updates.recovery_guide_running_upload'
              : 'cpa_updates.recovery_guide_running_prepare'
          )
        : t(progressPhaseKey);

  return (
    <section className={styles.productSection} aria-labelledby="cpa-update-title">
      <Card className={styles.release}>
        <div className={styles.plaqueRow}>
          <div className={styles.plaqueIdentity}>
            <span className={styles.plaqueIconTile} aria-hidden="true">
              <IconModelCluster size={20} />
            </span>
            <div className={styles.plaqueMain}>
              <div className={styles.plaqueTitleRow}>
                <h2 id="cpa-update-title">{t('cpa_updates.title')}</h2>
                <span
                  className={`${styles.plaqueVersion} ${
                    showTransitionArrow ? styles['is-transition'] : ''
                  }`}
                >
                  {showTransitionArrow ? `${currentVer} → ${transitionTarget}` : currentVer}
                </span>
                <span className={`status-pill ${pillTone} ${styles.plaqueStatus}`}>
                  <span className={`status-dot ${pillTone}`} aria-hidden="true" />
                  {pillLabel}
                </span>
              </div>
              <p className={styles.plaqueSubtitle} aria-live="polite" aria-atomic="true">
                {plaqueSubtitleText}
              </p>
            </div>
          </div>
          {(showAdoptBaselineBtn || (!external && !hideHeaderCheck)) && (
            <div className={styles.plaqueActions}>
              {showAdoptBaselineBtn && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={flow.busy || !flow.available || disabledByRecovery}
                  loading={!!flow.baselineBusy}
                  onClick={() => confirm('adopt_baseline')}
                >
                  {t('cpa_updates.adopt_baseline_action', {
                    version: status!.baseline!.pinned_version,
                  })}
                </Button>
              )}
              {!external && !hideHeaderCheck && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!flow.canCheck || disabledByRecovery}
                  loading={flow.busy}
                  onClick={() => void flow.check()}
                >
                  {!flow.busy && <IconRefreshCw size={15} aria-hidden="true" />}
                  {t('cpa_updates.check')}
                </Button>
              )}
            </div>
          )}
        </div>

        {hasInsetContent && (
          <div className={styles.plaqueInset}>
            {flow.storageError && (
              <p className={styles.warning} role="alert">
                {t('cpa_updates.storage_' + flow.storageError)}
              </p>
            )}

            {showCheckWarning && (
              <p className={styles.warning} role="status">
                {t(status?.last_error ? 'cpa_updates.check_failed' : 'cpa_updates.stale')}
              </p>
            )}

            {showBaselineHint && status?.baseline && (
              <p className={styles.flowHint} role="status">
                {t('cpa_updates.baseline_upgrade_hint', {
                  version: status.baseline.pinned_version,
                })}
              </p>
            )}

            {!external && flow.baselineAdoptedVersion && (
              <div className={styles.completedBanner} role="status" aria-live="polite">
                <div className={styles.completedText}>
                  <IconCheck size={16} aria-hidden="true" />
                  <p>
                    {t('cpa_updates.adopt_baseline_succeeded', {
                      version: flow.baselineAdoptedVersion,
                    })}
                  </p>
                </div>
              </div>
            )}

            {!external && flow.baselineErrorCode && (
              <p className={styles.warning} role="alert">
                {t('cpa_updates.adopt_baseline_failed', { code: flow.baselineErrorCode })}
              </p>
            )}

            {isStreamingFlow && (
              <div className={styles.liveProgressStrip} role="status" aria-live="polite">
                <div className={styles.liveProgressHeader}>
                  <span className={styles.liveProgressLabel}>{liveStepLabel}</span>
                  <span className={styles.liveProgressStat}>
                    {showPrepareProgress && progressTotal > 0
                      ? `${formatMB(progressReceived)} / ${formatMB(progressTotal)} · ${progressPercent}%`
                      : showPrepareProgress && progressPercent !== null
                        ? `${progressPercent}%`
                        : ''}
                  </span>
                </div>
                <div
                  className={styles.progressTrack}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={showPrepareProgress ? (progressPercent ?? undefined) : undefined}
                >
                  <div
                    className={`${styles.progressFill} ${
                      !showPrepareProgress || progressPercent === null
                        ? styles['is-indeterminate']
                        : ''
                    }`}
                    style={
                      showPrepareProgress && progressPercent !== null
                        ? { width: `${progressPercent}%` }
                        : undefined
                    }
                  />
                </div>
                <p className={styles.liveProgressFootnote}>
                  {t(
                    isUploadPrepare
                      ? 'cpa_updates.upload_leave_hint'
                      : intent?.phase === 'prepare' && !flow.recoveredSession
                        ? 'cpa_updates.auto_activate_progress_hint'
                        : 'cpa_updates.leave_hint'
                  )}
                </p>
              </div>
            )}

            {showPreparedCallout && intent && (
              <div className={styles.updateCallout}>
                <div className={styles.calloutRow}>
                  <div className={styles.calloutInfo}>
                    <div className={styles.calloutHeadline}>
                      <strong>
                        {t('cpa_updates.callout_prepared_title', {
                          version: intent.target_version,
                        })}
                      </strong>
                    </div>
                    <p className={styles.calloutDesc}>{t('cpa_updates.recovery_guide_prepared')}</p>
                  </div>
                  <div className={styles.calloutActions}>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!flow.canActivate || disabledByRecovery}
                      loading={flow.busy && intent.phase === 'activate'}
                      onClick={() => confirm('activate')}
                    >
                      {t('cpa_updates.activate_action')}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {recoveryGuide && (
              <div
                className={`${styles.recoveryBanner} ${
                  recoveryGuide.tone === 'is-warning'
                    ? styles['is-warning']
                    : recoveryGuide.tone === 'is-danger'
                      ? styles['is-danger']
                      : ''
                }`}
                role="status"
              >
                {recoveryGuide.tone === 'is-info' ? (
                  <IconInfo size={17} aria-hidden="true" />
                ) : (
                  <IconTriangleAlert size={17} aria-hidden="true" />
                )}
                <div className={styles.recoveryInlineRow} style={{ flex: 1 }}>
                  <div>
                    <p className={styles.recoveryBannerTitle}>{recoveryGuide.title}</p>
                    <p className={styles.recoveryBannerText}>{recoveryGuide.text}</p>
                  </div>
                  {(showRetryBtn || inlineForgetInBanner || showRequeryBtn) && (
                    <div className={styles.recoveryActionCluster}>
                      {showRetryBtn && intent && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={!flow.canRetry || disabledByRecovery}
                          loading={flow.busy}
                          onClick={() => {
                            if (intent.phase === 'activate') confirm('retry_activate');
                            else void flow.retry(intent);
                          }}
                        >
                          {t('cpa_updates.retry_same')}
                        </Button>
                      )}
                      {inlineForgetInBanner && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={!flow.recoveryRecord || flow.busy}
                          onClick={() => confirm('forget')}
                        >
                          {t('cpa_updates.forget')}
                        </Button>
                      )}
                      {showRequeryBtn && (
                        <Button
                          type="button"
                          size="sm"
                          variant={prioritizeRequery ? 'primary' : 'secondary'}
                          disabled={!flow.available || !flow.initialized}
                          loading={flow.busy}
                          onClick={() => void flow.refresh()}
                        >
                          {t('cpa_updates.requery')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {!recoveryGuide && showRequeryBtn && (
              <div className={styles.calloutActions}>
                <Button
                  type="button"
                  size="sm"
                  variant={prioritizeRequery ? 'primary' : 'secondary'}
                  disabled={!flow.available || !flow.initialized}
                  loading={flow.busy}
                  onClick={() => void flow.refresh()}
                >
                  {t('cpa_updates.requery')}
                </Button>
              </div>
            )}

            {flow.stage === 'context_changed' && !showFlow && (
              <p className={styles.warning} role="status">
                {t('cpa_updates.flow.context_changed')}
              </p>
            )}

            {showFlow && flow.stage === 'confirmed_failed' && (
              <p className={styles.warning} role="alert">
                {t('cpa_updates.failures.' + flow.failureCode, {
                  defaultValue: t('cpa_updates.failure_hint'),
                })}
              </p>
            )}

            {showCompletedBanner && (
              <div className={styles.completedBanner} role="status" aria-live="polite">
                <div className={styles.completedText}>
                  <IconCheck size={16} aria-hidden="true" />
                  <div>
                    <p>
                      {t('cpa_updates.completed_summary', {
                        version: intent?.target_version ?? status?.current_version ?? '',
                      })}
                    </p>
                    <span className={styles.completedMeta}>
                      {t('cpa_updates.flow.' + flow.stage)}
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDismissedTerminalKey(completionKey)}
                >
                  {t('cpa_updates.dismiss')}
                </Button>
              </div>
            )}

            {showUpdateCallout && (
              <div className={styles.updateCallout}>
                <div className={styles.calloutRow}>
                  <div className={styles.calloutInfo}>
                    <div className={styles.calloutHeadline}>
                      <strong>
                        {t('cpa_updates.callout_available_title', {
                          version: status?.target_version ?? '',
                        })}
                      </strong>
                    </div>
                    <p className={styles.calloutDesc}>{t('cpa_updates.callout_available_hint')}</p>
                  </div>
                  <div className={styles.calloutActions}>
                    <SegmentedTabs
                      idBase="cpa-prepare-source"
                      variant="joined"
                      responsiveFullWidth={false}
                      items={[
                        { id: 'github', label: t('cpa_updates.source_github') },
                        { id: 'cdn', label: t('cpa_updates.source_cdn') },
                        { id: 'upload', label: t('cpa_updates.source_upload') },
                      ]}
                      activeTab={sourceMode}
                      onChange={setSourceMode}
                      ariaLabel={t('cpa_updates.source_label')}
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!flow.canPrepare || prepareBlockedBySource || disabledByRecovery}
                      loading={flow.busy && flow.stage === 'submitting'}
                      onClick={handleStartOneClickUpdate}
                    >
                      {t(
                        sourceMode === 'upload'
                          ? 'cpa_updates.upload_update_now_action'
                          : flow.stage === 'confirmed_failed'
                            ? 'cpa_updates.new_attempt'
                            : 'cpa_updates.update_now_action'
                      )}
                    </Button>
                  </div>
                </div>

                {sourceMode === 'cdn' && (
                  <div className={styles.calloutSourceFields}>
                    <label className={styles.sourceFieldLabel} htmlFor="cpa-cdn-prefix">
                      {t('cpa_updates.cdn_prefix_label')}
                    </label>
                    <input
                      id="cpa-cdn-prefix"
                      type="url"
                      className={styles.sourceInput}
                      value={cdnPrefix}
                      placeholder={t('cpa_updates.cdn_prefix_placeholder')}
                      onChange={(event) => setCdnPrefix(event.target.value)}
                    />
                    {showCdnError && (
                      <p className={styles.sourceError} role="alert">
                        {t('cpa_updates.cdn_prefix_invalid')}
                      </p>
                    )}
                    <p className={styles.sourceHint}>{t('cpa_updates.cdn_prefix_hint')}</p>
                  </div>
                )}

                {sourceMode === 'upload' && (
                  <div className={styles.calloutSourceFields}>
                    <div className={styles.uploadRow}>
                      <input
                        id="cpa-upload-archive"
                        type="file"
                        accept=".tar.gz,application/gzip,application/x-gzip"
                        className={styles.uploadFileInput}
                        disabled={disabledByRecovery}
                        onChange={handleFileChange}
                      />
                      <label htmlFor="cpa-upload-archive" className={styles.uploadFileLabel}>
                        <IconArrowUpFromLine size={14} aria-hidden="true" />
                        {t('cpa_updates.upload_choose_file')}
                      </label>
                      {uploadFile && (
                        <span className={styles.uploadFileName}>{uploadFile.name}</span>
                      )}
                    </div>
                    {uploadErrorKey && (
                      <p className={styles.sourceError} role="alert">
                        {t(uploadErrorKey)}
                      </p>
                    )}
                    <p className={styles.sourceHint}>{t('cpa_updates.upload_file_hint')}</p>
                  </div>
                )}
              </div>
            )}

            {showDangerZone && (
              <details className={styles.recoveryDangerZone}>
                <summary>
                  <IconChevronRight size={14} aria-hidden="true" />
                  {t(
                    flow.stage === 'prepared' && !isRecoveryState
                      ? 'cpa_updates.prepared_controls_toggle'
                      : 'cpa_updates.recovery_advanced_toggle'
                  )}
                </summary>
                <div className={styles.recoveryDangerBody}>
                  <p>
                    {t(
                      flow.stage === 'prepared' && !isRecoveryState
                        ? 'cpa_updates.prepared_controls_hint'
                        : 'cpa_updates.recovery_advanced_hint'
                    )}
                  </p>
                  {flow.stage === 'prepared' && !isRecoveryState && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!flow.available || !flow.initialized}
                      loading={flow.busy}
                      onClick={() => void flow.refresh()}
                    >
                      {t('cpa_updates.requery')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={flow.busy || !flow.recoveryRecord}
                    onClick={() => confirm('forget')}
                  >
                    {t('cpa_updates.forget')}
                  </Button>
                </div>
              </details>
            )}
          </div>
        )}
      </Card>

      <Modal
        open={!!activeConfirmation}
        className={styles.cpaConfirmation}
        onClose={() => setConfirmation(null)}
        title={t(
          forgetting
            ? 'cpa_updates.forget_title'
            : adoptingBaseline
              ? 'cpa_updates.adopt_baseline_title'
              : updatingNow
                ? 'cpa_updates.update_now_title'
                : 'cpa_updates.activate_title',
          {
            version: updatingNow
              ? (activeConfirmation?.targetVersion ?? '')
              : (activeConfirmation?.intent?.target_version ?? ''),
          }
        )}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setConfirmation(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant={forgetting ? 'danger' : 'primary'}
              disabled={!confirmationAllowed}
              onClick={confirmAction}
            >
              {t(
                forgetting
                  ? 'cpa_updates.forget_confirm'
                  : adoptingBaseline
                    ? 'cpa_updates.adopt_baseline_confirm'
                    : updatingNow
                      ? 'cpa_updates.update_now_confirm'
                      : 'cpa_updates.activate_confirm'
              )}
            </Button>
          </>
        }
      >
        <p className={styles.confirmationText}>
          {t(
            forgetting
              ? 'cpa_updates.forget_warning'
              : adoptingBaseline
                ? 'cpa_updates.adopt_baseline_warning'
                : updatingNow
                  ? 'cpa_updates.update_now_warning'
                  : 'cpa_updates.activate_warning',
            {
              version: adoptingBaseline
                ? (status?.baseline?.pinned_version ?? '')
                : updatingNow
                  ? (activeConfirmation?.targetVersion ?? '')
                  : activeConfirmation?.intent?.target_version,
            }
          )}
        </p>
      </Modal>
    </section>
  );
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
