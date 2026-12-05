import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AuthFileItem, ClaudeResetStatus } from '@/types';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { IconRefreshCw } from '@/components/ui/icons';
import { getClaudeResetSession, readClaudeResetStatus } from '@/services/api/claudeQuotaReset';
import { apiClient, type ApiClientRequestScope } from '@/services/api/client';
import { normalizeAuthIndex } from '@/utils/authIndex';
import { getQuotaCredentialStoreKey } from '@/utils/quota/credentialScope';
import { getClaudeResetBlockReason, getClaudeResetsRemaining } from '@/utils/quota/claudeReset';
import styles from './ClaudeQuotaReset.module.scss';

const ERROR_CODES = new Set([
  'unknown',
  'busy',
  'pending',
  'request_changed',
  'retry_expired',
  'read_error',
  'auth_error',
  'rate_limited',
  'organization_error',
  'connection_changed',
  'eligibility_changed',
  'safety_unavailable',
  'storage_error',
  'ineligible',
  'unknown_grant',
  'expired',
  'paused',
  'not_usable',
  'exhausted',
  'cooldown',
  'not_limited',
  'no_usage',
]);
const errorCode = (error: unknown): string =>
  error instanceof Error && ERROR_CODES.has(error.message) ? error.message : 'read_error';

export function ClaudeResetSummary({ resetStatus }: { resetStatus?: ClaudeResetStatus | null }) {
  const { t, i18n } = useTranslation();
  const count = getClaudeResetsRemaining(resetStatus);
  const expiry = resetStatus?.grants
    .filter((grant) => grant.resetsLeft > 0)
    .map(
      (grant) =>
        `${grant.label || grant.id}: ${grant.resetsLeft}/${grant.resetsTotal} · ${
          grant.endsAt
            ? new Date(grant.endsAt).toLocaleString(i18n.language)
            : t('claude_reset.expiry_unknown')
        }`
    )
    .join('\n');
  return (
    <span className={styles.summary} data-claude-reset-summary="true" title={expiry || undefined}>
      <span>{t('claude_reset.remaining')}</span>
      <strong data-claude-reset-count="true">{count ?? '—'}</strong>
    </span>
  );
}

interface ClaudeQuotaResetProps {
  file: AuthFileItem;
  resetStatus?: ClaudeResetStatus | null;
  connectionKey: string;
  requestScope: ApiClientRequestScope;
  disabled?: boolean;
  hideSummary?: boolean;
  actionClassName?: string;
  onQuotaChanged: () => unknown;
}

export function ClaudeQuotaReset({
  file,
  resetStatus,
  connectionKey,
  requestScope,
  disabled = false,
  hideSummary = false,
  actionClassName,
  onQuotaChanged,
}: ClaudeQuotaResetProps) {
  const { t, i18n } = useTranslation();
  const radioName = useId();
  const authIndex = normalizeAuthIndex(file.authIndex ?? file.auth_index);
  const credentialKey = getQuotaCredentialStoreKey(file);
  const identity = `${connectionKey}:${credentialKey}`;
  const current = useRef({ identity, disabled, mounted: true });
  current.current = { identity, disabled, mounted: current.current.mounted };
  useEffect(() => {
    current.current.mounted = true;
    return () => {
      current.current.mounted = false;
    };
  }, []);
  const session = useMemo(
    () => getClaudeResetSession(connectionKey, credentialKey),
    [connectionKey, credentialKey]
  );
  const [view, setView] = useState({
    identity,
    open: false,
    busy: false,
    selected: '',
    pendingGrant: '',
    pendingRequestId: '',
    syncOnly: false,
    message: '',
    status: null as ClaudeResetStatus | null,
  });
  const [evidence, setEvidence] = useState<{
    identity: string;
    source: typeof resetStatus;
    value: typeof resetStatus;
  } | null>(null);
  const activeView =
    view.identity === identity
      ? view
      : { ...view, open: false, selected: '', pendingGrant: '', status: null };
  const busy = useRef(false);
  const isCurrent = () =>
    current.current.mounted && current.current.identity === identity && !current.current.disabled;
  const finishBusy = () => {
    busy.current = false;
    if (current.current.mounted && current.current.identity === identity) {
      setView((previous) => ({ ...previous, busy: false }));
    }
  };
  const canConfirm =
    !disabled &&
    !activeView.busy &&
    activeView.message !== 'request_changed' &&
    Boolean(activeView.selected) &&
    (activeView.pendingGrant
      ? Boolean(activeView.pendingRequestId) && activeView.selected === activeView.pendingGrant
      : Boolean(
          activeView.status && !getClaudeResetBlockReason(activeView.status, activeView.selected)
        ));

  const openDialog = async () => {
    if (busy.current || disabled || !authIndex) return;
    busy.current = true;
    const epoch = apiClient.getConnectionEpoch();
    const isActive = () => isCurrent() && apiClient.getConnectionEpoch() === epoch;
    setView({
      identity,
      open: true,
      busy: true,
      selected: '',
      pendingGrant: '',
      pendingRequestId: '',
      syncOnly: false,
      message: '',
      status: null,
    });
    try {
      const pending = session.pending;
      if (pending) {
        setView({
          identity,
          open: true,
          busy: false,
          selected: pending.grantId,
          pendingGrant: pending.grantId,
          pendingRequestId: pending.requestId,
          syncOnly: pending.phase === 'sync',
          message: pending.phase === 'sync' ? 'sync_pending' : 'unknown',
          status: null,
        });
        return;
      }
      const status = await readClaudeResetStatus(authIndex, requestScope);
      if (!isActive()) return;
      const selected =
        status.grants.find(
          (grant) => grant.id === status.nextGrantId && !getClaudeResetBlockReason(status, grant.id)
        )?.id ??
        status.grants.find((grant) => !getClaudeResetBlockReason(status, grant.id))?.id ??
        '';
      setEvidence({ identity, source: resetStatus, value: status });
      setView({
        identity,
        open: true,
        busy: false,
        selected,
        pendingGrant: '',
        pendingRequestId: '',
        syncOnly: false,
        message: '',
        status,
      });
    } catch (error) {
      if (isActive())
        setView((previous) => ({ ...previous, busy: false, message: errorCode(error) }));
    } finally {
      finishBusy();
    }
  };

  const confirm = async () => {
    if (busy.current || !canConfirm || !authIndex || !isCurrent()) return;
    busy.current = true;
    const epoch = apiClient.getConnectionEpoch();
    const isActive = () => isCurrent() && apiClient.getConnectionEpoch() === epoch;
    setView((previous) => ({ ...previous, busy: true, message: '' }));
    try {
      const grant = activeView.status?.grants.find((item) => item.id === activeView.selected);
      const result = await session.redeem({
        authIndex,
        grantId: activeView.selected,
        expectedRemaining: grant?.resetsLeft,
        expectedRequestId: activeView.pendingRequestId || undefined,
        requestScope,
        isCurrent: isActive,
      });
      if (!isActive()) return;
      const pending = session.pending;
      setView((previous) => ({
        ...previous,
        message: result,
        selected: pending?.grantId ?? '',
        pendingGrant: pending?.grantId ?? '',
        pendingRequestId: pending?.requestId ?? '',
        syncOnly: pending?.phase === 'sync',
        status: pending ? previous.status : null,
      }));
      if (!pending || pending.phase === 'sync') {
        setEvidence({ identity, source: resetStatus, value: null });
        try {
          await onQuotaChanged();
        } catch {
          if (isActive()) setView((previous) => ({ ...previous, message: 'refresh_failed' }));
        }
      }
    } catch (error) {
      if (isActive()) {
        let pendingGrant = activeView.pendingGrant;
        let pendingRequestId = activeView.pendingRequestId;
        let syncOnly = activeView.syncOnly;
        try {
          const pending = session.pending;
          pendingGrant = pending?.grantId ?? '';
          pendingRequestId = pending?.requestId ?? '';
          syncOnly = pending?.phase === 'sync';
        } catch {
          /* Preserve the safety error. */
        }
        setView((previous) => ({
          ...previous,
          message: errorCode(error),
          pendingGrant,
          pendingRequestId,
          syncOnly,
          selected: pendingGrant || previous.selected,
          status: pendingGrant ? previous.status : null,
        }));
      }
    } finally {
      finishBusy();
    }
  };

  const action = (
    <Button
      variant="secondary"
      size="xs"
      className={actionClassName}
      disabled={disabled || !authIndex}
      title={t('claude_reset.use')}
      aria-label={t('claude_reset.use')}
      aria-haspopup="dialog"
      data-claude-reset-action="open"
      data-quota-reset-action={hideSummary ? 'true' : undefined}
      onClick={() => void openDialog()}
    >
      <IconRefreshCw size={13} />
      {t('claude_reset.use')}
    </Button>
  );
  return (
    <>
      {hideSummary ? (
        action
      ) : (
        <div className={styles.control}>
          <ClaudeResetSummary
            resetStatus={
              evidence?.identity === identity && evidence.source === resetStatus
                ? evidence.value
                : resetStatus
            }
          />
          {action}
        </div>
      )}
      <Modal
        open={activeView.open}
        title={t('claude_reset.title')}
        closeDisabled={activeView.busy}
        onClose={() => setView((previous) => ({ ...previous, open: false }))}
        footer={
          <div className={styles.actions}>
            <Button
              variant="secondary"
              disabled={activeView.busy}
              onClick={() => setView((previous) => ({ ...previous, open: false }))}
            >
              {t('common.cancel')}
            </Button>
            <Button
              data-claude-reset-action="confirm"
              disabled={!canConfirm}
              loading={activeView.busy}
              onClick={() => void confirm()}
            >
              {t(
                activeView.syncOnly
                  ? 'claude_reset.sync_retry'
                  : activeView.pendingGrant
                    ? 'claude_reset.retry'
                    : 'claude_reset.confirm'
              )}
            </Button>
          </div>
        }
      >
        <p>
          {t(
            activeView.syncOnly
              ? 'claude_reset.sync_pending'
              : activeView.pendingGrant
                ? 'claude_reset.retry_confirm'
                : 'claude_reset.confirm_text',
            {
              name: file.name,
            }
          )}
        </p>
        {activeView.busy ? <p role="status">{t('common.loading')}</p> : null}
        {activeView.status ? (
          <fieldset className={styles.grants} disabled={activeView.busy || disabled}>
            <legend>{t('claude_reset.choose_grant')}</legend>
            {activeView.status.grants.length === 0 ? <p>{t('claude_reset.empty')}</p> : null}
            {activeView.status.grants.map((grant) => {
              const reason = getClaudeResetBlockReason(activeView.status!, grant.id);
              return (
                <label key={grant.id} className={styles.grant}>
                  <input
                    type="radio"
                    name={radioName}
                    value={grant.id}
                    checked={activeView.selected === grant.id}
                    disabled={Boolean(reason) || Boolean(activeView.pendingGrant)}
                    onChange={() => setView((previous) => ({ ...previous, selected: grant.id }))}
                  />
                  <span className={styles.grantDetails}>
                    <strong>
                      {t(
                        `claude_reset.kind_${grant.givesBackWeekly ? 'fable' : (grant.resetType ?? 'unknown')}`
                      )}{' '}
                      · {grant.label || grant.id}
                    </strong>
                    <span>
                      {t('claude_reset.count', {
                        left: grant.resetsLeft,
                        total: grant.resetsTotal,
                      })}
                    </span>
                    <span>
                      {t('claude_reset.ends', {
                        date: grant.endsAt
                          ? new Date(grant.endsAt).toLocaleString(i18n.language)
                          : t('claude_reset.expiry_unknown'),
                      })}
                    </span>
                    {reason ? <span>{t(`claude_reset.${reason}`)}</span> : null}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ) : null}
        {activeView.message ? (
          <p role="status" className={styles.message}>
            {t(`claude_reset.${activeView.message}`)}
          </p>
        ) : null}
      </Modal>
    </>
  );
}
