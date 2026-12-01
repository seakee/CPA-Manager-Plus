import axios from 'axios';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/stores';
import { usePanelFeatureAvailability } from '@/hooks/usePanelFeatureAvailability';
import { Button } from '@/components/ui/Button';
import { IconArrowUpFromLine, IconChevronRight, IconX } from '@/components/ui/icons';
import {
  managerUpdateRequest,
  type ReleaseInfo,
  type SelfUpdateStatus,
  type UpdateChannel,
  type UpdateStatus,
} from './managerUpdateApi';
import styles from './ManagerUpdates.module.scss';

export interface ManagerUpdateConnection {
  base: string;
  key: string;
}

export interface SelfUpdateObservationToken {
  generation: number;
  sequence: number;
}

interface Updates {
  status: UpdateStatus | null;
  available: boolean;
  busy: boolean;
  error: boolean;
  errorCode: string | null;
  connection?: ManagerUpdateConnection | null;
  refresh: () => Promise<void>;
  check: () => Promise<void>;
  setChannel: (channel: UpdateChannel) => Promise<void>;
  beginSelfUpdateObservation?: () => SelfUpdateObservationToken;
  commitSelfUpdateObservation?: (
    token: SelfUpdateObservationToken,
    nextSelf: SelfUpdateStatus | undefined
  ) => boolean;
  getLatestVerifiedSelfUpdate?: () => SelfUpdateStatus | null;
}
const Context = createContext<Updates>({
  status: null,
  available: false,
  busy: false,
  error: false,
  errorCode: null,
  connection: null,
  refresh: async () => {},
  check: async () => {},
  setChannel: async () => {},
});
// eslint-disable-next-line react-refresh/only-export-components
export const useManagerUpdates = () => useContext(Context);

export function ManagerUpdates({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const onUpdatesPage = pathname.replace(/\/+$/, '') === '/system/updates';
  const viewingUpdates = useRef(onUpdatesPage);
  const updatePageVisits = useRef(0);
  const auth = useAuthStore((s) => s.isAuthenticated);
  const key = useAuthStore((s) => s.managementKey);
  const availability = usePanelFeatureAvailability();
  const base = availability.managerServiceBase;
  const available = auth && availability.managerServiceAvailable && !!base;
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [notification, setNotification] = useState<ReleaseInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const generation = useRef(0);
  const requestSequence = useRef(0);
  const observationSequence = useRef(0);
  const publishedSelfUpdateSequence = useRef(0);
  const latestVerifiedSelfUpdate = useRef<SelfUpdateStatus | null>(null);
  const channelGeneration = useRef(0);
  const latestStatus = useRef<UpdateStatus | null>(null);
  const claiming = useRef<object | null>(null);
  const mutation = useRef<object | null>(null);
  useLayoutEffect(() => {
    viewingUpdates.current = onUpdatesPage;
    if (onUpdatesPage) {
      updatePageVisits.current += 1;
      setNotification(null);
    }
  }, [onUpdatesPage]);

  const beginSelfUpdateObservation = useCallback(
    (): SelfUpdateObservationToken => ({
      generation: generation.current,
      sequence: ++observationSequence.current,
    }),
    []
  );

  const commitSelfUpdateObservation = useCallback(
    (token: SelfUpdateObservationToken, nextSelf: SelfUpdateStatus | undefined): boolean => {
      if (
        !nextSelf ||
        nextSelf.supported !== true ||
        token.generation !== generation.current ||
        token.sequence <= publishedSelfUpdateSequence.current
      ) {
        return false;
      }
      publishedSelfUpdateSequence.current = token.sequence;
      latestVerifiedSelfUpdate.current = nextSelf;
      setStatus((prev) => {
        const merged = prev ? { ...prev, self_update: nextSelf } : prev;
        latestStatus.current = merged;
        return merged;
      });
      return true;
    },
    []
  );

  const getLatestVerifiedSelfUpdate = useCallback(() => latestVerifiedSelfUpdate.current, []);

  const refresh = useCallback(
    async (suffix = '', method = 'GET', body?: unknown) => {
      if (!available || (method === 'GET' && mutation.current)) return;
      const current = generation.current;
      const request = ++requestSequence.current;
      const obsSeq = ++observationSequence.current;
      const channel = channelGeneration.current;
      try {
        const rawNext = await managerUpdateRequest<UpdateStatus>(base, key, suffix, method, body);
        if (current !== generation.current || request !== requestSequence.current) return;
        let next = rawNext;
        if (
          rawNext.self_update?.supported === true &&
          obsSeq > publishedSelfUpdateSequence.current
        ) {
          publishedSelfUpdateSequence.current = obsSeq;
          latestVerifiedSelfUpdate.current = rawNext.self_update;
        } else if (latestVerifiedSelfUpdate.current !== null) {
          next = {
            ...rawNext,
            self_update: latestVerifiedSelfUpdate.current,
          };
        }
        latestStatus.current = next;
        setStatus(next);
        setError(false);
        setErrorCode(null);
        const eligible = next.state === 'update_available' && !next.stale && !next.last_error;
        setNotification((old) =>
          eligible &&
          !viewingUpdates.current &&
          old?.release.version === next.target?.release.version
            ? old
            : null
        );
        if (eligible && document.visibilityState === 'visible' && !claiming.current) {
          const claim = {};
          const visit = updatePageVisits.current;
          const claimedOnUpdatesPage = viewingUpdates.current;
          claiming.current = claim;
          try {
            // 更新页也领取一次，记录该版本已被查看，但不叠加浮层。
            const info = await managerUpdateRequest<ReleaseInfo | null>(
              base,
              key,
              '/notification',
              'POST'
            );
            const latest = latestStatus.current;
            if (
              current === generation.current &&
              channel === channelGeneration.current &&
              visit === updatePageVisits.current &&
              !claimedOnUpdatesPage &&
              !viewingUpdates.current &&
              info &&
              latest?.state === 'update_available' &&
              !latest.stale &&
              !latest.last_error &&
              latest.target?.release.version === info.release.version
            )
              setNotification(info);
          } finally {
            if (claiming.current === claim) claiming.current = null;
          }
        }
      } catch (err) {
        if (current === generation.current && request === requestSequence.current) {
          latestStatus.current = null;
          setNotification(null);
          setError(true);
          const responseCode =
            axios.isAxiosError(err) &&
            typeof (err.response?.data as { code?: unknown } | undefined)?.code === 'string'
              ? (err.response?.data as { code: string }).code.trim() || null
              : null;
          setErrorCode(responseCode);
        }
      }
    },
    [available, base, key]
  );

  useEffect(() => {
    generation.current += 1;
    observationSequence.current = 0;
    publishedSelfUpdateSequence.current = 0;
    latestVerifiedSelfUpdate.current = null;
    latestStatus.current = null;
    claiming.current = null;
    mutation.current = null;
    setStatus(null);
    setNotification(null);
    setError(false);
    setErrorCode(null);
    setBusy(false);
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 60_000);
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      generation.current += 1;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);

  const mutate = async (suffix: string, method: string, data?: unknown) => {
    if (!available || mutation.current) return;
    const pending = {};
    mutation.current = pending;
    if (suffix === '/channel') {
      channelGeneration.current += 1;
      latestStatus.current = null;
      setNotification(null);
    }
    setBusy(true);
    try {
      await refresh(suffix, method, data);
    } finally {
      if (mutation.current === pending) {
        mutation.current = null;
        setBusy(false);
      }
    }
  };
  const dismiss = () => {
    const tag = notification?.release.version;
    setNotification(null);
    if (tag)
      void managerUpdateRequest(base, key, '/dismiss', 'POST', { version: tag }).catch(() => {});
  };
  const language = i18n.language.startsWith('zh') ? 'zh' : 'en';
  return (
    <Context.Provider
      value={{
        status,
        available,
        busy,
        error,
        errorCode,
        connection: available ? { base, key } : null,
        refresh,
        check: () => mutate('/check', 'POST'),
        setChannel: (channel) => mutate('/channel', 'PUT', { channel_preference: channel }),
        beginSelfUpdateObservation,
        commitSelfUpdateObservation,
        getLatestVerifiedSelfUpdate,
      }}
    >
      {children}
      {available && !error && !onUpdatesPage && notification && (
        <aside className={styles.notice} role="status" aria-live="polite">
          <Link
            to="/system/updates"
            className={styles.noticeLink}
            aria-label={t('manager_updates.view_version', {
              version: notification.release.version,
            })}
            onClick={dismiss}
          >
            <span className={styles.noticeIcon} aria-hidden="true">
              <IconArrowUpFromLine size={18} />
            </span>
            <div className={styles.noticeBody}>
              <strong className={styles.noticeTitle}>
                {t('manager_updates.new_version', { version: notification.release.version })}
              </strong>
              <p className={styles.noticeSummary}>
                {notification.content.summary[language] || notification.content.summary.en}
              </p>
              <span className={styles.noticeAction}>
                {t('manager_updates.view_update')}
                <IconChevronRight size={14} aria-hidden="true" />
              </span>
            </div>
          </Link>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            iconOnly
            className={styles.close}
            onClick={dismiss}
            aria-label={t('manager_updates.dismiss')}
            title={t('manager_updates.dismiss')}
          >
            <IconX size={16} aria-hidden="true" />
          </Button>
        </aside>
      )}
    </Context.Provider>
  );
}
