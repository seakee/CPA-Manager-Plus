import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SegmentedTabs } from '@/components/ui/SegmentedTabs';
import { PageControlBar } from '@/components/common/PageControlBar';
import type { DrawerStatusTone } from '@/components/common/WorkspaceDrawer';
import {
  IconArrowUpFromLine,
  IconCheck,
  IconCopy,
  IconExternalLink,
  IconFileText,
  IconRefreshCw,
  IconRotateCcw,
  IconSettings,
  IconShieldCheck,
  IconTriangleAlert,
} from '@/components/ui/icons';
import {
  buildDashboardVersionReleaseURL,
  normalizeDashboardReleaseTag,
} from '@/features/dashboard/versionReleaseLinks';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import { copyToClipboard } from '@/utils/clipboard';
import { formatDateTime } from '@/utils/format';
import { isValidHttpsCDNPrefix } from './cpaUpdateApi';
import {
  activateManagerSlot,
  createSlotAttemptId,
  DEFAULT_SLOT_CDN_PRESETS,
  deleteManagerStagedSlot,
  fetchManagerUpdateStatus,
  MANAGER_SLOT_MAX_UPLOAD_BYTES,
  ManagerSelfUpdateError,
  prepareManagerSlot,
  rollbackManagerSlot,
  uploadManagerSlot,
  type SelfUpdateStatus,
  type SlotAsset,
  type SlotPrepareOperation,
  type UpdateChannel,
  type UpdateStatus,
} from './managerUpdateApi';
import {
  ManagerUpdateDrawer,
  RECOVERY_RESTORE_COMMAND,
  type ManagerUpdateDrawerTab,
  type StagedSlotItem,
} from './ManagerUpdateDrawer';
import {
  useManagerUpdates,
  type SelfUpdateObservationToken,
} from './ManagerUpdates';
import {
  classifyCheckError,
  isSafeGuideUrl,
  resolveSelfUpdateErrorGuidance,
} from './updateErrorClassifier';
import { useCPAUpdateFlow } from './useCPAUpdateFlow';
import { CPAUpdateCard } from './CPAUpdateCard';
import styles from './ManagerUpdatePage.module.scss';

const CHANNELS: UpdateChannel[] = ['auto', 'stable', 'rc', 'beta'];
const RECONNECT_TIMEOUT_MS = 90_000;
const RECONNECT_POLL_INTERVAL_MS = 2_000;
const PREPARE_POLL_INTERVAL_MS = 1_000;
const SLOT_FILENAME_VERSION_RE = /^cpamp-slot_(.+)_linux_(amd64|arm64)\.tar\.gz$/;
const CANONICAL_TAG_RE =
  /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:rc|beta|alpha)(?:\.[0-9A-Za-z-]+)?)?$/;
const EXPLICIT_REJECTION_HTTP_STATUSES = new Set([400, 401, 403, 404, 409, 413, 422]);

function isExplicitServerRejection(err: unknown): boolean {
  return (
    err instanceof ManagerSelfUpdateError &&
    err.httpStatus !== undefined &&
    EXPLICIT_REJECTION_HTTP_STATUSES.has(err.httpStatus) &&
    err.code !== 'invalid_response'
  );
}

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isInProgressPhase(phase?: SlotPrepareOperation['phase']): boolean {
  return phase === 'downloading' || phase === 'verifying' || phase === 'staging';
}

function findMatchedSlotAsset(
  assets: ReadonlyArray<SlotAsset> | undefined,
  hostPlatform?: string
): SlotAsset | undefined {
  if (!assets?.length) return undefined;
  const normalizedHostPlatform = hostPlatform?.trim();
  if (normalizedHostPlatform) {
    return assets.find((asset) => asset.platform === normalizedHostPlatform);
  }
  return assets.find((asset) => asset.platform.startsWith('linux/'));
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseSemverParts(raw: string): ParsedSemver | null {
  const trimmed = raw.trim();
  if (!CANONICAL_TAG_RE.test(trimmed)) return null;
  const withoutV = trimmed.slice(1);
  const dashIdx = withoutV.indexOf('-');
  const core = dashIdx >= 0 ? withoutV.slice(0, dashIdx) : withoutV;
  const pre = dashIdx >= 0 ? withoutV.slice(dashIdx + 1).split('.') : [];
  const [major, minor, patch] = core.split('.').map((n) => Number.parseInt(n, 10));
  return { major, minor, patch, prerelease: pre };
}

function compareSemver(aRaw: string, bRaw: string): number | null {
  const a = parseSemverParts(aRaw);
  const b = parseSemverParts(bRaw);
  if (!a || !b) return null;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const maxLen = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    if (i >= a.prerelease.length) return -1;
    if (i >= b.prerelease.length) return 1;
    const pa = a.prerelease[i];
    const pb = b.prerelease[i];
    const na = /^\d+$/.test(pa) ? Number.parseInt(pa, 10) : null;
    const nb = /^\d+$/.test(pb) ? Number.parseInt(pb, 10) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na - nb;
    } else if (na !== null) {
      return -1;
    } else if (nb !== null) {
      return 1;
    } else if (pa !== pb) {
      return pa < pb ? -1 : 1;
    }
  }
  return 0;
}

function extractSummaryFallback(notes: string): string {
  const lines = notes
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s*/, '').trim())
    .filter(Boolean);
  return lines.slice(0, 3).join(' ');
}

function extractErrorState(err: unknown): SlotErrorState {
  if (err instanceof ManagerSelfUpdateError) {
    return { code: err.code, message: err.messageText };
  }
  return {
    code: 'request_failed',
    message: err instanceof Error ? err.message : '',
  };
}

type SlotSourceMode = 'github' | 'cdn' | 'upload';
type SlotConfirmation =
  | {
      kind: 'update_now';
      scope: string;
      version: string;
      origin: 'inline' | 'offline_drawer';
      sourceMode: SlotSourceMode;
      cdnPrefix: string;
      uploadFile: File | null;
    }
  | { kind: 'activate'; scope: string; version: string }
  | { kind: 'rollback'; scope: string; activeSlot: string; targetVersion: string };

interface ReconnectState {
  scope: string;
  action: 'activate' | 'rollback';
  targetVersion: string;
  rolledBackFromSlot?: string;
  attemptId?: string;
  legacyNoAttemptId?: boolean;
  startedAt: number;
  trialTimeoutSeconds: number;
  phase: 'polling' | 'trial';
}

interface SlotErrorState {
  code: string;
  message: string;
}
export interface ManagerUpdatePageProps {
  panelVersion?: string;
}

export function ManagerUpdatePage({
  panelVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '',
}: ManagerUpdatePageProps = {}) {
  const { t, i18n } = useTranslation();
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const {
    status,
    connection,
    available,
    busy,
    error,
    errorCode,
    refresh,
    check,
    setChannel,
    beginSelfUpdateObservation,
    commitSelfUpdateObservation,
    getLatestVerifiedSelfUpdate,
  } = useManagerUpdates();
  const connectionBase = connection?.base || '';
  const connectionKey = connection?.key || '';
  const hasConnection = Boolean(connectionBase && connectionKey);
  const connectionScope = `${connectionBase}::${connectionKey}`;
  const connectionScopeRef = useRef(connectionScope);
  const connectionGenRef = useRef(0);
  if (connectionScopeRef.current !== connectionScope) {
    connectionScopeRef.current = connectionScope;
    connectionGenRef.current += 1;
  }
  const connectionGen = connectionGenRef.current;
  const localSlotOpSeqRef = useRef(0);
  const cpaMutationLockedRef = useRef(false);
  const switchSubmittingSyncOpRef = useRef<{
    scope: string;
    gen: number;
    token: number;
  } | null>(null);
  const cpa = useCPAUpdateFlow({
    isActivationBlocked: () =>
      (switchSubmittingSyncOpRef.current?.scope === connectionScopeRef.current &&
        switchSubmittingSyncOpRef.current?.gen === connectionGenRef.current) ||
      cpaMutationLockedRef.current,
  });
  const refreshCPA = cpa.refresh;
  const [globalChecking, setGlobalChecking] = useState({ cpamp: false, cpa: false });
  const globalCheckingRef = useRef({ cpamp: false, cpa: false });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<ManagerUpdateDrawerTab>('offline');

  const [sourceMode, setSourceMode] = useState<SlotSourceMode>('github');
  const [cdnPrefix, setCdnPrefix] = useState('');
  const [inlineUploadFile, setInlineUploadFile] = useState<File | null>(null);

  const [offlineFile, setOfflineFile] = useState<File | null>(null);
  const [offlineVersion, setOfflineVersion] = useState('');
  const [cardDragActive, setCardDragActive] = useState(false);

  const [slotBusyOp, setSlotBusyOp] = useState<{
    scope: string;
    gen: number;
    token: number;
  } | null>(null);
  const slotBusy = slotBusyOp?.scope === connectionScope && slotBusyOp?.gen === connectionGen;
  const [slotError, setSlotError] = useState<SlotErrorState | null>(null);
  const [uploadProgressState, setUploadProgressState] = useState<{
    scope: string;
    gen: number;
    token: number;
    origin: 'inline' | 'offline_stage' | 'offline_activate';
    loaded: number;
    total: number;
  } | null>(null);
  const uploadProgress =
    uploadProgressState &&
    uploadProgressState.scope === connectionScope &&
    uploadProgressState.gen === connectionGen
      ? { loaded: uploadProgressState.loaded, total: uploadProgressState.total }
      : null;
  const activeOfflineUploadMode: 'stage' | 'activate' | null =
    slotBusy &&
    uploadProgressState &&
    uploadProgressState.scope === connectionScope &&
    uploadProgressState.gen === connectionGen
      ? uploadProgressState.origin === 'offline_stage'
        ? 'stage'
        : uploadProgressState.origin === 'offline_activate'
          ? 'activate'
          : null
      : null;
  const [confirmation, setConfirmation] = useState<SlotConfirmation | null>(null);
  const [liveSelfUpdate, setLiveSelfUpdate] = useState<{
    scope: string;
    base: SelfUpdateStatus | undefined;
    value: SelfUpdateStatus;
    currentVersion?: string;
  } | null>(null);
  const [verifiedSelfSnapshot, setVerifiedSelfSnapshot] = useState<{
    scope: string;
    value: SelfUpdateStatus;
  } | null>(null);
  const [activePrepareWatch, setActivePrepareWatch] = useState(false);
  const [optimisticStagedState, setOptimisticStagedState] = useState<{
    scope: string;
    gen: number;
    version: string;
  } | null>(null);
  const optimisticStaged =
    optimisticStagedState?.scope === connectionScope &&
    optimisticStagedState?.gen === connectionGen
      ? optimisticStagedState.version
      : null;
  const [dismissedTrialRollbackKey, setDismissedTrialRollbackKey] = useState<string | null>(null);
  const [manualRollbackSuppressed, setManualRollbackSuppressed] = useState<{
    scope: string;
    version: string;
  } | null>(null);
  const [switchSubmittingOp, setSwitchSubmittingOp] = useState<{
    scope: string;
    gen: number;
    token: number;
  } | null>(null);
  const switchSubmitting =
    switchSubmittingOp?.scope === connectionScope &&
    switchSubmittingOp?.gen === connectionGen;
  const [reconnectState, setReconnectState] = useState<ReconnectState | null>(null);
  const reconnect = reconnectState?.scope === connectionScope ? reconnectState : null;
  const [reconnectTimedOutScope, setReconnectTimedOutScope] = useState<string | null>(null);
  const reconnectTimedOut = reconnectTimedOutScope === connectionScope;
  const [ambiguousSwitchState, setAmbiguousSwitchState] = useState<{
    scope: string;
    action: 'activate' | 'rollback';
    targetVersion: string;
    sourceSlot?: string;
    attemptId: string;
    legacyNoAttemptId?: boolean;
  } | null>(null);
  const ambiguousSwitch =
    ambiguousSwitchState?.scope === connectionScope ? ambiguousSwitchState : null;
  const [ambiguousRefreshing, setAmbiguousRefreshing] = useState(false);
  const [latchedRecoveryState, setLatchedRecoveryState] = useState<{
    scope: string;
    active: boolean;
    failureCode: string;
  }>({ scope: connectionScope, active: false, failureCode: '' });
  const latchedRecovery =
    latchedRecoveryState.scope === connectionScope
      ? latchedRecoveryState
      : { scope: connectionScope, active: false, failureCode: '' };
  const [slotCompletedState, setSlotCompletedState] = useState<{
    scope: string;
    gen: number;
    action: 'activate' | 'rollback';
    version: string;
  } | null>(null);
  const slotCompleted =
    slotCompletedState?.scope === connectionScope && slotCompletedState?.gen === connectionGen
      ? slotCompletedState
      : null;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [recoveryCopyState, setRecoveryCopyState] = useState<'idle' | 'copied' | 'copy_failed'>(
    'idle'
  );
  const recoveryCopyTimerRef = useRef<number | undefined>(undefined);
  const ambiguousSwitchRef = useRef(ambiguousSwitch);
  ambiguousSwitchRef.current = ambiguousSwitch;
  const ambiguousRefreshingRef = useRef(false);
  const recheckAmbiguousSwitchRef = useRef<(() => Promise<void>) | null>(null);
  const errorRef = useRef(error);
  const mountedRef = useRef(true);
  const autoCheckedCPAScopeRef = useRef<string | null>(null);
  const autoActivateTargetRef = useRef<{
    scope: string;
    gen: number;
    version: string;
  } | null>(null);
  const liveActivationGateRef = useRef<{
    scope: string;
    gen: number;
    connectionBase: string;
    connectionKey: string;
    hasConnection: boolean;
    locked: boolean;
  }>({
    scope: '',
    gen: 0,
    connectionBase: '',
    connectionKey: '',
    hasConnection: false,
    locked: true,
  });
  const executeSlotActivationRef = useRef<
    ((version: string, expectedScope: string, expectedGen?: number) => Promise<void>) | null
  >(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      autoActivateTargetRef.current = null;
    };
  }, []);
  useEffect(() => {
    ambiguousSwitchRef.current = ambiguousSwitch;
  }, [ambiguousSwitch]);
  useEffect(() => {
    errorRef.current = error;
  }, [error]);

  const refreshUpdates = useCallback(async () => {
    const tasks: Promise<unknown>[] = [refreshCPA()];
    if (ambiguousSwitchRef.current && recheckAmbiguousSwitchRef.current) {
      tasks.push(recheckAmbiguousSwitchRef.current());
    } else {
      tasks.push(refresh());
    }
    await Promise.allSettled(tasks);
  }, [refresh, refreshCPA]);

  useHeaderRefresh(refreshUpdates, available || cpa.available);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(
    () => () => {
      if (recoveryCopyTimerRef.current !== undefined) {
        globalThis.clearTimeout(recoveryCopyTimerRef.current);
      }
    },
    []
  );

  const openDrawer = useCallback((tab: ManagerUpdateDrawerTab) => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  }, []);

  const isUnknownVersionFailure =
    !error &&
    status?.state === 'unknown_version' &&
    (!status.last_error || status.last_error === 'unknown running version');
  const failed = error || (!!status?.last_error && !isUnknownVersionFailure);
  const stale = !!status?.stale;
  const selfUpdate = status?.self_update;
  const selfUpdateRef = useRef(selfUpdate);
  const lastLayoutScopeRef = useRef(connectionScope);
  const prevSupportedSelfRef = useRef<SelfUpdateStatus | undefined>(undefined);
  const localObservationSeqRef = useRef(0);
  const localPublishedSeqRef = useRef(0);
  const localLatestVerifiedSelfRef = useRef<SelfUpdateStatus | null>(null);
  useLayoutEffect(() => {
    const scopeChanged = lastLayoutScopeRef.current !== connectionScope;
    lastLayoutScopeRef.current = connectionScope;
    selfUpdateRef.current = selfUpdate;
    connectionScopeRef.current = connectionScope;
    if (scopeChanged) {
      prevSupportedSelfRef.current = undefined;
      localObservationSeqRef.current = 0;
      localPublishedSeqRef.current = 0;
      localLatestVerifiedSelfRef.current = null;
    }
    if (selfUpdate?.supported === true && selfUpdate !== prevSupportedSelfRef.current) {
      prevSupportedSelfRef.current = selfUpdate;
      const seq = ++localObservationSeqRef.current;
      localPublishedSeqRef.current = seq;
      localLatestVerifiedSelfRef.current = selfUpdate;
    }
  }, [selfUpdate, connectionScope]);
  const beginSelfObservation = useCallback((): {
    scope: string;
    providerToken: SelfUpdateObservationToken | null;
    localSeq: number;
  } => ({
    scope: connectionScopeRef.current,
    providerToken: beginSelfUpdateObservation ? beginSelfUpdateObservation() : null,
    localSeq: ++localObservationSeqRef.current,
  }), [beginSelfUpdateObservation]);
  const applyLiveSelfUpdate = useCallback(
    (
      obs: { scope: string; providerToken: SelfUpdateObservationToken | null; localSeq: number },
      nextSelf: SelfUpdateStatus | undefined,
      nextCurrentVersion?: string
    ): boolean => {
      if (!nextSelf || nextSelf.supported !== true || obs.scope !== connectionScopeRef.current) {
        return false;
      }
      if (obs.providerToken && commitSelfUpdateObservation) {
        const accepted = commitSelfUpdateObservation(obs.providerToken, nextSelf);
        if (!accepted) return false;
        localPublishedSeqRef.current = Math.max(localPublishedSeqRef.current, obs.localSeq);
        localLatestVerifiedSelfRef.current = nextSelf;
        setLiveSelfUpdate({
          scope: obs.scope,
          base: selfUpdateRef.current,
          value: nextSelf,
          currentVersion: nextCurrentVersion,
        });
        return true;
      }
      if (obs.localSeq <= localPublishedSeqRef.current) {
        return false;
      }
      localPublishedSeqRef.current = obs.localSeq;
      localLatestVerifiedSelfRef.current = nextSelf;
      setLiveSelfUpdate({
        scope: obs.scope,
        base: selfUpdateRef.current,
        value: nextSelf,
        currentVersion: nextCurrentVersion,
      });
      return true;
    },
    [commitSelfUpdateObservation]
  );
  const readLatestVerifiedSelf = useCallback(
    (): SelfUpdateStatus | undefined =>
      (getLatestVerifiedSelfUpdate ? getLatestVerifiedSelfUpdate() : null) ??
      localLatestVerifiedSelfRef.current ??
      undefined,
    [getLatestVerifiedSelfUpdate]
  );
  useEffect(() => {
    localSlotOpSeqRef.current += 1;
    preparePollOpIdRef.current = null;
    autoCheckedCPAScopeRef.current = null;
    autoActivateTargetRef.current = null;
    switchSubmittingSyncOpRef.current = null;
    ambiguousRefreshingRef.current = false;
    setActivePrepareWatch(false);
    setOptimisticStagedState(null);
    setManualRollbackSuppressed(null);
    setSlotCompletedState(null);
    setSlotError(null);
    setSlotBusyOp(null);
    setUploadProgressState(null);
    setSwitchSubmittingOp(null);
    setReconnectState(null);
    setReconnectTimedOutScope(null);
    setAmbiguousSwitchState(null);
    setAmbiguousRefreshing(false);
    setLatchedRecoveryState({ scope: connectionScope, active: false, failureCode: '' });
  }, [connectionScope]);
  const scopedVerifiedSelf =
    verifiedSelfSnapshot && verifiedSelfSnapshot.scope === connectionScope
      ? verifiedSelfSnapshot.value
      : null;
  const activeLiveSelf =
    liveSelfUpdate &&
    liveSelfUpdate.scope === connectionScope &&
    liveSelfUpdate.base === selfUpdate
      ? liveSelfUpdate.value
      : null;
  const activeSelfUpdate =
    activeLiveSelf ??
    (selfUpdate?.supported === true ? selfUpdate : scopedVerifiedSelf ?? selfUpdate);
  if (activeSelfUpdate?.supported === true && scopedVerifiedSelf !== activeSelfUpdate) {
    setVerifiedSelfSnapshot({ scope: connectionScope, value: activeSelfUpdate });
  }
  const selfUpdateSupported = Boolean(activeSelfUpdate?.supported);
  const serverExplicitRecovery =
    activeSelfUpdate?.supported === true && activeSelfUpdate.state === 'recovery_required';
  const serverExplicitNonRecovery =
    activeSelfUpdate?.supported === true &&
    Boolean(activeSelfUpdate.state) &&
    activeSelfUpdate.state !== 'recovery_required';
  if (serverExplicitRecovery) {
    const nextCode = activeSelfUpdate?.last_failure_code || '';
    if (
      latchedRecoveryState.scope !== connectionScope ||
      !latchedRecoveryState.active ||
      latchedRecoveryState.failureCode !== nextCode
    ) {
      setLatchedRecoveryState({ scope: connectionScope, active: true, failureCode: nextCode });
    }
  } else if (serverExplicitNonRecovery && latchedRecovery.active) {
    setLatchedRecoveryState({ scope: connectionScope, active: false, failureCode: '' });
  }
  const recoveryRequired = serverExplicitRecovery || latchedRecovery.active;
  const recoveryFailureCode =
    (serverExplicitRecovery ? activeSelfUpdate?.last_failure_code : '') ||
    latchedRecovery.failureCode;
  const recoveryLocked = recoveryRequired;
  const ambiguousLocked = Boolean(ambiguousSwitch) || reconnectTimedOut;
  const upgradeAllowed = !failed && !stale && !recoveryLocked;
  const info = available && status?.state === 'update_available' ? status.target : undefined;
  const state = status?.state || (available ? 'loading' : 'unavailable');
  const channel =
    status && ['stable', 'rc', 'beta'].includes(status.channel) ? status.channel : 'auto';
  const checkedAt = status?.last_success_at ? new Date(status.last_success_at) : null;
  const checkedTime =
    checkedAt && Number.isFinite(checkedAt.getTime()) && checkedAt.getUTCFullYear() > 1
      ? formatDateTime(checkedAt, i18n.language)
      : '';
  const currentVersion =
    status?.current_version ||
    (available ? t('manager_updates.loading') : t('manager_updates.unavailable'));
  const runningSlot =
    activeSelfUpdate?.supported === true
      ? activeSelfUpdate.active_slot || ''
      : status?.active_slot || activeSelfUpdate?.active_slot || '';
  const baseImageVersion = status?.base_image_version || activeSelfUpdate?.base_version || '';

  const stagedSlots = useMemo(() => {
    const base = activeSelfUpdate?.staged_slots ?? [];
    if (optimisticStaged && !base.includes(optimisticStaged)) {
      return [...base, optimisticStaged];
    }
    return base;
  }, [activeSelfUpdate?.staged_slots, optimisticStaged]);

  const targetVersion = info?.release.version ?? '';
  const hostPlatform = status?.host_platform;
  const matchedSlotAsset = useMemo(
    () => findMatchedSlotAsset(info?.distribution.slot?.assets, hostPlatform),
    [info?.distribution.slot?.assets, hostPlatform]
  );
  const targetHasSlotAsset = Boolean(matchedSlotAsset);
  const directSlotUpgradeReady = Boolean(
    available &&
      info &&
      upgradeAllowed &&
      status?.upgrade_action === 'direct' &&
      !info.update.breaking &&
      !info.update.migration_required &&
      activeSelfUpdate?.supported &&
      targetHasSlotAsset
  );

  const liveObservedCurrentVersion = activeLiveSelf ? liveSelfUpdate?.currentVersion : undefined;
  const effectiveRunningVersion =
    runningSlot && compareSemver(runningSlot, runningSlot) !== null
      ? runningSlot
      : (activeSelfUpdate?.supported === true ? activeSelfUpdate.running_version : undefined) ||
        liveObservedCurrentVersion ||
        status?.current_version ||
        '';

  const manualRollbackSuppressedVersion =
    manualRollbackSuppressed && manualRollbackSuppressed.scope === connectionScope
      ? manualRollbackSuppressed.version
      : null;

  const stagedSlotItems = useMemo<StagedSlotItem[]>(() => {
    const sorted = [...stagedSlots].sort((a, b) => compareSemver(b, a) ?? (b < a ? -1 : 1));
    return sorted.map((ver) => {
      const cmp = effectiveRunningVersion ? compareSemver(ver, effectiveRunningVersion) : null;
      const isRunning = Boolean(
        (runningSlot && ver === runningSlot) ||
          (activeSelfUpdate?.active_slot && ver === activeSelfUpdate.active_slot)
      );
      const isProtected = Boolean(
        isRunning ||
          (effectiveRunningVersion && ver === effectiveRunningVersion) ||
          (activeSelfUpdate?.active_slot && ver === activeSelfUpdate.active_slot) ||
          (activeSelfUpdate?.rollback_target_version &&
            ver === activeSelfUpdate.rollback_target_version)
      );
      const isFailedRolledBack = Boolean(
        activeSelfUpdate?.state === 'rolled_back' &&
          activeSelfUpdate.last_rolled_back_slot &&
          ver === activeSelfUpdate.last_rolled_back_slot &&
          optimisticStaged !== ver
      );
      return {
        version: ver,
        isNewer: cmp !== null && cmp > 0,
        isRunning,
        isProtected,
        isFailedRolledBack,
      };
    });
  }, [
    stagedSlots,
    effectiveRunningVersion,
    runningSlot,
    activeSelfUpdate?.active_slot,
    activeSelfUpdate?.rollback_target_version,
    activeSelfUpdate?.state,
    activeSelfUpdate?.last_rolled_back_slot,
    optimisticStaged,
  ]);

  const promotableNewerStagedSlots = useMemo(
    () =>
      stagedSlotItems.filter(
        (item) =>
          item.isNewer &&
          !item.isFailedRolledBack &&
          item.version !== manualRollbackSuppressedVersion
      ),
    [stagedSlotItems, manualRollbackSuppressedVersion]
  );
  const offlineStagedTarget = promotableNewerStagedSlots[0]?.version ?? '';
  const newerStagedCount = promotableNewerStagedSlots.length;
  const isTargetStaged = Boolean(
    targetVersion && promotableNewerStagedSlots.some((item) => item.version === targetVersion)
  );

  const readyToActivateVersion = isTargetStaged
    ? targetVersion
    : !directSlotUpgradeReady && offlineStagedTarget
      ? offlineStagedTarget
      : offlineStagedTarget &&
          targetVersion &&
          (compareSemver(offlineStagedTarget, targetVersion) ?? -1) >= 0
        ? offlineStagedTarget
        : '';

  const trialRollbackKey =
    activeSelfUpdate?.state === 'rolled_back' && activeSelfUpdate.last_rolled_back_slot
      ? `${connectionScope}:${activeSelfUpdate?.last_attempt_id || ''}:${activeSelfUpdate.last_rolled_back_slot}`
      : null;
  const showTrialRollbackBanner = Boolean(
    !recoveryRequired &&
      activeSelfUpdate?.state === 'rolled_back' &&
      activeSelfUpdate.last_rolled_back_slot &&
      trialRollbackKey !== dismissedTrialRollbackKey
  );
  const activePrepareOp = activeSelfUpdate?.prepare_operation ?? null;
  const preparingAsync = isInProgressPhase(activePrepareOp?.phase);
  const preparePollTargetRef = useRef<string | null>(null);
  const preparePollOpIdRef = useRef<string | null>(null);

  // Determine trial countdown deadline & live ticking state.
  const parsedTrialDeadline = useMemo(() => {
    const raw = activeSelfUpdate?.trial_deadline_at;
    if (!raw) return null;
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }, [activeSelfUpdate?.trial_deadline_at]);

  const pendingServerSwitch = Boolean(
    activeSelfUpdate?.supported === true && activeSelfUpdate.active_attempt_id
  );
  const inTrialPhase = Boolean(
    reconnect?.phase === 'trial' || activeSelfUpdate?.state === 'trial'
  );
  const inFocusedTrialOrReconnect = Boolean(
    reconnect || activeSelfUpdate?.state === 'trial' || pendingServerSwitch
  );
  const mutationLocked = Boolean(
    slotBusy || switchSubmitting || inFocusedTrialOrReconnect || recoveryLocked || ambiguousLocked
  );
  const cpaMutationLocked = Boolean(
    switchSubmitting || recoveryLocked || inFocusedTrialOrReconnect || ambiguousLocked
  );
  cpaMutationLockedRef.current = cpaMutationLocked;
  liveActivationGateRef.current = {
    scope: connectionScope,
    gen: connectionGen,
    connectionBase,
    connectionKey,
    hasConnection,
    locked:
      (switchSubmittingSyncOpRef.current?.scope === connectionScope &&
        switchSubmittingSyncOpRef.current?.gen === connectionGen) ||
      switchSubmitting ||
      inFocusedTrialOrReconnect ||
      recoveryLocked ||
      ambiguousLocked,
  };
  const cpaCheck = cpa.check;
  const cpaMode = cpa.status?.mode;
  const cpaState = cpa.status?.state;
  const cpaStale = Boolean(cpa.status?.stale);
  const cpaLastError = cpa.status?.last_error;
  const cpaAutoCheckScope = `${connectionScope}::${cpa.scope}`;

  useEffect(() => {
    if (
      cpa.available &&
      cpa.initialized &&
      cpaMode === 'embedded' &&
      cpa.canCheck &&
      !cpa.busy &&
      !cpaMutationLocked &&
      !cpa.statusError &&
      !cpaLastError &&
      (cpaState === 'never_checked' || cpaStale) &&
      autoCheckedCPAScopeRef.current !== cpaAutoCheckScope
    ) {
      autoCheckedCPAScopeRef.current = cpaAutoCheckScope;
      void cpaCheck();
    }
  }, [
    cpa.available,
    cpa.initialized,
    cpaMode,
    cpa.canCheck,
    cpa.busy,
    cpaMutationLocked,
    cpa.statusError,
    cpaLastError,
    cpaState,
    cpaStale,
    cpaAutoCheckScope,
    cpaCheck,
  ]);

  const trialDeadlineMs =
    parsedTrialDeadline ??
    (inTrialPhase && reconnect
      ? reconnect.startedAt + reconnect.trialTimeoutSeconds * 1000
      : null);

  const showTrialCountdown = Boolean(inTrialPhase && trialDeadlineMs !== null);

  useEffect(() => {
    if (!showTrialCountdown) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setNowMs(Date.now());
    });
    const interval = globalThis.setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => {
      cancelled = true;
      globalThis.clearInterval(interval);
    };
  }, [showTrialCountdown, trialDeadlineMs]);

  const trialRemainingSeconds =
    showTrialCountdown && trialDeadlineMs !== null
      ? Math.max(0, Math.ceil((trialDeadlineMs - nowMs) / 1000))
      : null;

  // Poll prepare operation while running asynchronously.
  const pollingPrepare = preparingAsync || activePrepareWatch;
  useEffect(() => {
    if (!pollingPrepare || !hasConnection) return;

    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    const tick = async () => {
      if (cancelled) return;
      try {
        const obs = beginSelfObservation();
        const next = await fetchManagerUpdateStatus(
          connectionBase,
          connectionKey,
          controller.signal
        );
        const nextSelf = next.self_update;
        if (!nextSelf || !nextSelf.supported) {
          if (!cancelled) {
            timer = setTimeout(() => void tick(), PREPARE_POLL_INTERVAL_MS);
          }
          return;
        }
        const accepted = applyLiveSelfUpdate(obs, nextSelf, next.current_version);
        if (!accepted) {
          if (!cancelled) {
            timer = setTimeout(() => void tick(), PREPARE_POLL_INTERVAL_MS);
          }
          return;
        }
        const op = nextSelf.prepare_operation;
        if (!op) {
          preparePollOpIdRef.current = null;
          autoActivateTargetRef.current = null;
          setOptimisticStagedState((prev) => (prev?.scope === connectionScope ? null : prev));
          setActivePrepareWatch(false);
          setSlotBusyOp((prev) => (prev?.scope === connectionScope ? null : prev));
          await refresh();
          return;
        }
        const trackedOpId = preparePollOpIdRef.current;
        const opIdMismatched = Boolean(trackedOpId && op.id && op.id !== trackedOpId);
        if (opIdMismatched) {
          autoActivateTargetRef.current = null;
        }
        if (op && !isInProgressPhase(op.phase)) {
          preparePollOpIdRef.current = null;
          setActivePrepareWatch(false);
          setSlotBusyOp((prev) => (prev?.scope === connectionScope ? null : prev));
          if (op.phase === 'failed') {
            autoActivateTargetRef.current = null;
            setSlotError({
              code: op.error_code || 'prepare_failed',
              message: op.error_code || 'Slot prepare failed',
            });
          } else if (op.phase === 'succeeded' && !opIdMismatched) {
            const ver = op.target_version || preparePollTargetRef.current || targetVersion;
            const authoritativelyStaged = Boolean(
              op.target_version
                ? nextSelf.staged_slots.includes(op.target_version)
                : ver && nextSelf.staged_slots.includes(ver)
            );
            const capturedAutoTarget = authoritativelyStaged
              ? autoActivateTargetRef.current
              : null;
            autoActivateTargetRef.current = null;
            setSlotError(null);
            if (authoritativelyStaged) {
              const stagedVer = op.target_version || ver;
              setManualRollbackSuppressed((prev) =>
                prev?.version === stagedVer ? null : prev
              );
              setOptimisticStagedState({
                scope: connectionScope,
                gen: connectionGenRef.current,
                version: stagedVer,
              });
              setDrawerOpen(false);
              await refresh();
              if (
                mountedRef.current &&
                capturedAutoTarget &&
                capturedAutoTarget.scope === liveActivationGateRef.current.scope &&
                capturedAutoTarget.gen === liveActivationGateRef.current.gen &&
                capturedAutoTarget.gen === connectionGenRef.current &&
                capturedAutoTarget.version === stagedVer &&
                !liveActivationGateRef.current.locked
              ) {
                await executeSlotActivationRef.current?.(
                  stagedVer,
                  capturedAutoTarget.scope,
                  capturedAutoTarget.gen
                );
              }
              return;
            }
            if (ver) {
              setOptimisticStagedState((prev) =>
                prev?.scope === connectionScope && prev.version === ver ? null : prev
              );
            }
          } else {
            autoActivateTargetRef.current = null;
          }
          await refresh();
          return;
        }
      } catch {
        // Keep polling transiently while prepare runs.
      }
      if (!cancelled) {
        timer = setTimeout(() => void tick(), PREPARE_POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => void tick(), PREPARE_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [pollingPrepare, hasConnection, connectionBase, connectionKey, connectionScope, refresh, targetVersion, beginSelfObservation, applyLiveSelfUpdate]);

  // Poll reconnect / trial progress after local activate or rollback action.
  const reconnectScope = reconnect?.scope;
  const reconnectAction = reconnect?.action;
  const reconnectTarget = reconnect?.targetVersion;
  const reconnectRolledBackFromSlot = reconnect?.rolledBackFromSlot ?? '';
  const reconnectAttemptId = reconnect?.attemptId ?? '';
  const reconnectLegacyNoAttemptId = Boolean(reconnect?.legacyNoAttemptId);
  const reconnectStartedAt = reconnect?.startedAt;

  useEffect(() => {
    if (
      !reconnectScope ||
      reconnectScope !== connectionScope ||
      !reconnectAction ||
      !reconnectTarget ||
      !reconnectStartedAt ||
      !hasConnection
    ) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    const scheduleNext = () => {
      if (cancelled || connectionScopeRef.current !== reconnectScope) return;
      if (Date.now() - reconnectStartedAt >= RECONNECT_TIMEOUT_MS) {
        setReconnectState((prev) => (prev?.scope === reconnectScope ? null : prev));
        setReconnectTimedOutScope(reconnectScope);
        setAmbiguousSwitchState({
          scope: reconnectScope,
          action: reconnectAction,
          targetVersion: reconnectTarget,
          attemptId: reconnectAttemptId,
          legacyNoAttemptId: reconnectLegacyNoAttemptId,
        });
        return;
      }
      timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
    };

    const poll = async () => {
      if (cancelled || connectionScopeRef.current !== reconnectScope) return;
      if (Date.now() - reconnectStartedAt >= RECONNECT_TIMEOUT_MS) {
        setReconnectState((prev) => (prev?.scope === reconnectScope ? null : prev));
        setReconnectTimedOutScope(reconnectScope);
        setAmbiguousSwitchState({
          scope: reconnectScope,
          action: reconnectAction,
          targetVersion: reconnectTarget,
          attemptId: reconnectAttemptId,
          legacyNoAttemptId: reconnectLegacyNoAttemptId,
        });
        return;
      }
      try {
        const obs = beginSelfObservation();
        const next = await fetchManagerUpdateStatus(
          connectionBase,
          connectionKey,
          controller.signal
        );
        if (cancelled) return;
        const nextSelf = next.self_update;
        if (nextSelf?.supported === true) {
          const accepted = applyLiveSelfUpdate(obs, nextSelf, next.current_version);
          if (!accepted) {
            scheduleNext();
            return;
          }
        }
        setNowMs(Date.now());
        if (reconnectAction === 'activate') {
          const matchesAttempt =
            Boolean(reconnectAttemptId) &&
            nextSelf?.supported === true &&
            nextSelf.last_attempt_id === reconnectAttemptId;
          if (
            matchesAttempt &&
            (nextSelf.last_rolled_back_slot === reconnectTarget ||
              nextSelf.state === 'recovery_required')
          ) {
            setReconnectState((prev) => (prev?.scope === reconnectScope ? null : prev));
            setReconnectTimedOutScope((prev) => (prev === reconnectScope ? null : prev));
            setOptimisticStagedState((prev) => (prev?.scope === reconnectScope ? null : prev));
            await refresh();
            return;
          }
        } else if (
          nextSelf?.supported === true &&
          nextSelf.state === 'recovery_required' &&
          (!reconnectAttemptId || nextSelf.last_attempt_id === reconnectAttemptId)
        ) {
          setReconnectState((prev) => (prev?.scope === reconnectScope ? null : prev));
          setReconnectTimedOutScope((prev) => (prev === reconnectScope ? null : prev));
          setOptimisticStagedState((prev) => (prev?.scope === reconnectScope ? null : prev));
          await refresh();
          return;
        }

        if (next.current_version === reconnectTarget) {
          if (nextSelf?.state === 'trial') {
            const trialMatches =
              reconnectAction === 'activate' &&
              Boolean(reconnectAttemptId) &&
              nextSelf.supported === true &&
              nextSelf.active_attempt_id === reconnectAttemptId;
            if (trialMatches) {
              setReconnectState((prev) =>
                prev &&
                prev.scope === reconnectScope &&
                prev.targetVersion === reconnectTarget &&
                prev.phase !== 'trial'
                  ? { ...prev, phase: 'trial' }
                  : prev
              );
            }
            scheduleNext();
            return;
          }
          const rollbackVerified =
            reconnectAction === 'rollback' &&
            nextSelf?.supported === true &&
            Boolean(nextSelf.state) &&
            nextSelf.state !== 'trial' &&
            nextSelf.state !== 'recovery_required' &&
            !nextSelf.active_attempt_id &&
            (reconnectLegacyNoAttemptId ||
              (Boolean(reconnectAttemptId) && nextSelf.last_attempt_id === reconnectAttemptId));
          const activateCommitted =
            reconnectAction === 'activate' &&
            Boolean(reconnectAttemptId) &&
            nextSelf?.supported === true &&
            nextSelf.state === 'committed' &&
            !nextSelf.active_attempt_id &&
            nextSelf.last_attempt_id === reconnectAttemptId;
          if (nextSelf?.state !== 'recovery_required' && (activateCommitted || rollbackVerified)) {
            if (reconnectAction === 'rollback' && reconnectRolledBackFromSlot) {
              setManualRollbackSuppressed({
                scope: connectionScopeRef.current,
                version: reconnectRolledBackFromSlot,
              });
            }
            setReconnectState((prev) => (prev?.scope === reconnectScope ? null : prev));
            setReconnectTimedOutScope((prev) => (prev === reconnectScope ? null : prev));
            setAmbiguousSwitchState((prev) => (prev?.scope === reconnectScope ? null : prev));
            setOptimisticStagedState((prev) => (prev?.scope === reconnectScope ? null : prev));
            setSlotCompletedState({
              scope: reconnectScope,
              gen: connectionGenRef.current,
              action: reconnectAction,
              version: reconnectTarget,
            });
            await refresh();
            return;
          }
        }
      } catch {
        // Expected during restart / 503 trial hold / connection reset.
      }

      scheduleNext();
    };
    timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    reconnectScope,
    connectionScope,
    reconnectAction,
    reconnectTarget,
    reconnectRolledBackFromSlot,
    reconnectAttemptId,
    reconnectLegacyNoAttemptId,
    reconnectStartedAt,
    hasConnection,
    connectionBase,
    connectionKey,
    refresh,
    beginSelfObservation,
    applyLiveSelfUpdate,
  ]);

  // Automatically observe standalone trial window after browser refresh.
  const observingStandaloneTrial = Boolean(
    !reconnect &&
      hasConnection &&
      (activeSelfUpdate?.state === 'trial' || pendingServerSwitch)
  );
  const observedWasTrial = activeSelfUpdate?.state === 'trial';
  const observedTrialAttemptId = activeSelfUpdate?.active_attempt_id || '';
  const observedTrialTarget = activeSelfUpdate?.active_slot || effectiveRunningVersion || '';

  const isVerifiedAmbiguousTerminal = useCallback(
    (
      current: {
        action: 'activate' | 'rollback';
        targetVersion: string;
        sourceSlot?: string;
        attemptId: string;
        legacyNoAttemptId?: boolean;
      },
      verifiedSelf: SelfUpdateStatus | undefined,
      verifiedRunningVersion?: string
    ): boolean => {
      if (
        !verifiedSelf ||
        verifiedSelf.supported !== true ||
        !verifiedSelf.state ||
        verifiedSelf.state === 'trial' ||
        Boolean(verifiedSelf.active_attempt_id)
      ) {
        return false;
      }
      if (verifiedSelf.state === 'recovery_required') {
        return true;
      }
      if (current.legacyNoAttemptId && current.action === 'rollback') {
        const runningVer = verifiedSelf.running_version || verifiedRunningVersion || '';
        return Boolean(runningVer) && runningVer === current.targetVersion;
      }
      return Boolean(current.attemptId) && verifiedSelf.last_attempt_id === current.attemptId;
    },
    []
  );

  useEffect(() => {
    if (!observingStandaloneTrial || !hasConnection) return;

    let cancelled = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    const poll = async () => {
      if (cancelled) return;
      try {
        const obs = beginSelfObservation();
        const next = await fetchManagerUpdateStatus(
          connectionBase,
          connectionKey,
          controller.signal
        );
        if (cancelled) return;
        const nextSelf = next.self_update;
        if (!nextSelf || !nextSelf.supported || !nextSelf.state) {
          if (!cancelled) {
            timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
          }
          return;
        }
        setNowMs(Date.now());
        if (nextSelf.state === 'trial' || Boolean(nextSelf.active_attempt_id)) {
          applyLiveSelfUpdate(obs, nextSelf, next.current_version);
          if (!cancelled) {
            timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
          }
          return;
        }
        if (
          observedTrialAttemptId &&
          nextSelf.last_attempt_id !== observedTrialAttemptId &&
          nextSelf.state !== 'recovery_required'
        ) {
          if (!cancelled) {
            timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
          }
          return;
        }
        const accepted = applyLiveSelfUpdate(obs, nextSelf, next.current_version);
        if (!accepted) {
          if (!cancelled) {
            timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
          }
          return;
        }
        if (observedWasTrial && nextSelf.state === 'committed') {
          setSlotCompletedState({
            scope: connectionScopeRef.current,
            gen: connectionGenRef.current,
            action: 'activate',
            version: nextSelf.active_slot || next.current_version || observedTrialTarget,
          });
        }
        if (
          ambiguousSwitchRef.current &&
          isVerifiedAmbiguousTerminal(
            ambiguousSwitchRef.current,
            nextSelf,
            next.current_version
          )
        ) {
          const currentAmbiguous = ambiguousSwitchRef.current;
          if (
            currentAmbiguous.action === 'rollback' &&
            currentAmbiguous.sourceSlot &&
            nextSelf.state !== 'recovery_required'
          ) {
            setManualRollbackSuppressed({
              scope: connectionScopeRef.current,
              version: currentAmbiguous.sourceSlot,
            });
            setOptimisticStagedState((prev) =>
              prev?.scope === currentAmbiguous.scope && prev.version === currentAmbiguous.sourceSlot
                ? null
                : prev
            );
          }
          setAmbiguousSwitchState((prev) => (prev?.scope === currentAmbiguous.scope ? null : prev));
          setReconnectTimedOutScope((prev) => (prev === currentAmbiguous.scope ? null : prev));
          setSlotError(null);
        }
        await refresh();
        return;
      } catch {
        // Tolerate brief transient disconnect during trial check.
      }
      if (!cancelled) {
        timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => void poll(), RECONNECT_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    observingStandaloneTrial,
    observedWasTrial,
    observedTrialAttemptId,
    observedTrialTarget,
    hasConnection,
    connectionBase,
    connectionKey,
    beginSelfObservation,
    applyLiveSelfUpdate,
    refresh,
    isVerifiedAmbiguousTerminal,
  ]);

  // Inline upload & offline drawer file validation.
  const validateArchiveFile = (file: File | null): string | null => {
    if (!file) return null;
    if (file.size <= 0) return 'manager_updates.slot_upload_file_empty';
    if (file.size > MANAGER_SLOT_MAX_UPLOAD_BYTES) {
      return 'manager_updates.slot_upload_file_too_large';
    }
    return null;
  };

  const inlineUploadErrorKey = validateArchiveFile(inlineUploadFile);
  const offlineUploadErrorKey = validateArchiveFile(offlineFile);

  const trimmedPrefix = cdnPrefix.trim();
  const cdnPrefixValid = trimmedPrefix !== '' && isValidHttpsCDNPrefix(trimmedPrefix);
  const cdnPresets = activeSelfUpdate?.cdn_presets?.length
    ? activeSelfUpdate.cdn_presets
    : DEFAULT_SLOT_CDN_PRESETS;
  const offlineVersionTrimmed = offlineVersion.trim();
  const offlineVersionValid = CANONICAL_TAG_RE.test(offlineVersionTrimmed);
  const detectedOfflineVersion = offlineFile
    ? (SLOT_FILENAME_VERSION_RE.exec(offlineFile.name.trim())?.[1] ?? '')
    : '';
  const offlineVersionAutoDetected = CANONICAL_TAG_RE.test(detectedOfflineVersion);

  const handleSelectOfflineFile = useCallback((file: File | null) => {
    setOfflineFile(file);
    setSlotError(null);
    if (!file) {
      setOfflineVersion('');
      return;
    }
    const match = SLOT_FILENAME_VERSION_RE.exec(file.name.trim());
    setOfflineVersion(match?.[1] ?? '');
  }, []);

  const handleClearOfflineFile = useCallback(() => {
    setOfflineFile(null);
    setOfflineVersion('');
  }, []);

  const handleChangeOfflineVersion = useCallback((value: string) => {
    setOfflineVersion(value);
  }, []);

  const handleInlineFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setInlineUploadFile(file);
    setSlotError(null);
    try {
      event.target.value = '';
    } catch {
      // Ignore read-only synthetic event targets in tests.
    }
  };

  const executeSlotActivation = useCallback(
    async (version: string, expectedScope: string, expectedGen?: number) => {
      const gate = liveActivationGateRef.current;
      const latestSelf = readLatestVerifiedSelf() ?? selfUpdateRef.current;
      if (
        !mountedRef.current ||
        !gate.hasConnection ||
        gate.locked ||
        gate.scope !== expectedScope ||
        (expectedGen !== undefined &&
          (gate.gen !== expectedGen || connectionGenRef.current !== expectedGen)) ||
        Boolean(ambiguousSwitchRef.current) ||
        latestSelf?.state === 'recovery_required' ||
        latestSelf?.state === 'trial' ||
        Boolean(latestSelf?.active_attempt_id) ||
        (Array.isArray(latestSelf?.staged_slots) && !latestSelf.staged_slots.includes(version))
      ) {
        return;
      }
      const requestAttemptId = createSlotAttemptId();
      const opGen = gate.gen;
      const opToken = ++localSlotOpSeqRef.current;
      const isCurrentSwitchOwner = () =>
        mountedRef.current &&
        connectionScopeRef.current === expectedScope &&
        connectionGenRef.current === opGen &&
        switchSubmittingSyncOpRef.current?.token === opToken;
      switchSubmittingSyncOpRef.current = { scope: expectedScope, gen: opGen, token: opToken };
      liveActivationGateRef.current = { ...gate, locked: true };
      setSlotError(null);
      setSlotCompletedState((prev) => (prev?.scope === expectedScope ? null : prev));
      setReconnectTimedOutScope((prev) => (prev === expectedScope ? null : prev));
      setSwitchSubmittingOp({ scope: expectedScope, gen: opGen, token: opToken });
      setSlotBusyOp({ scope: expectedScope, gen: opGen, token: opToken });
      try {
        const res = await activateManagerSlot(
          gate.connectionBase,
          gate.connectionKey,
          version,
          requestAttemptId
        );
        if (!isCurrentSwitchOwner()) {
          return;
        }
        const normalizedActivateTarget =
          typeof res.target_version === 'string' ? res.target_version.trim() : '';
        if (res.accepted !== true || !normalizedActivateTarget) {
          throw new ManagerSelfUpdateError(
            'invalid_response',
            'Slot activation response is missing valid acceptance fields',
            202
          );
        }
        if (!res.legacy_fallback && res.attempt_id !== requestAttemptId) {
          throw new ManagerSelfUpdateError(
            'invalid_response',
            'Slot activation response attempt_id did not match submitted request',
            202
          );
        }
        const effectiveAttemptId = res.legacy_fallback ? res.attempt_id : requestAttemptId;
        if (!effectiveAttemptId) {
          throw new ManagerSelfUpdateError(
            'invalid_response',
            'Slot activation response is missing attempt_id',
            202
          );
        }
        setManualRollbackSuppressed((prev) =>
          prev?.version === normalizedActivateTarget || prev?.version === version ? null : prev
        );
        setNowMs(Date.now());
        setReconnectState({
          scope: expectedScope,
          action: 'activate',
          targetVersion: normalizedActivateTarget,
          attemptId: effectiveAttemptId,
          startedAt: Date.now(),
          trialTimeoutSeconds: res.trial_timeout_seconds ?? 60,
          phase: 'polling',
        });
      } catch (err) {
        if (!isCurrentSwitchOwner()) {
          return;
        }
        if (!isExplicitServerRejection(err)) {
          setAmbiguousSwitchState({
            scope: expectedScope,
            action: 'activate',
            targetVersion: version,
            attemptId: requestAttemptId,
          });
        }
        setSlotError(extractErrorState(err));
      } finally {
        if (switchSubmittingSyncOpRef.current?.token === opToken) {
          switchSubmittingSyncOpRef.current = null;
        }
        if (mountedRef.current) {
          setSwitchSubmittingOp((prev) => (prev?.token === opToken ? null : prev));
          setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
        }
      }
    },
    [readLatestVerifiedSelf]
  );

  useEffect(() => {
    executeSlotActivationRef.current = executeSlotActivation;
  }, [executeSlotActivation]);

  const handlePrepare = async (params: {
    scope: string;
    version: string;
    sourceMode: SlotSourceMode;
    cdnPrefix: string;
    uploadFile: File | null;
    autoActivate: boolean;
  }) => {
    const gate = liveActivationGateRef.current;
    if (
      !mountedRef.current ||
      !gate.hasConnection ||
      gate.locked ||
      slotBusy ||
      gate.scope !== params.scope ||
      !directSlotUpgradeReady ||
      targetVersion !== params.version
    ) {
      return;
    }
    const ver = params.version;
    const chosenSource = params.sourceMode;
    const chosenPrefix = params.cdnPrefix.trim();
    setSlotError(null);
    setSlotCompletedState((prev) => (prev?.scope === params.scope ? null : prev));
    setReconnectTimedOutScope((prev) => (prev === params.scope ? null : prev));
    const obs = beginSelfObservation();
    const opGen = gate.gen;
    const opToken = ++localSlotOpSeqRef.current;
    const isUploadMode = chosenSource === 'upload';
    preparePollTargetRef.current = ver;
    autoActivateTargetRef.current = params.autoActivate
      ? { scope: params.scope, gen: opGen, version: ver }
      : null;
    setSlotBusyOp({ scope: params.scope, gen: opGen, token: opToken });
    try {
      let nextSelf: SelfUpdateStatus;
      if (isUploadMode) {
        const fileToUpload = params.uploadFile;
        if (
          !fileToUpload ||
          fileToUpload.size <= 0 ||
          fileToUpload.size > MANAGER_SLOT_MAX_UPLOAD_BYTES
        ) {
          autoActivateTargetRef.current = null;
          setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
          return;
        }
        setUploadProgressState({
          scope: params.scope,
          gen: opGen,
          token: opToken,
          origin: 'inline',
          loaded: 0,
          total: fileToUpload.size,
        });
        nextSelf = await uploadManagerSlot(
          gate.connectionBase,
          gate.connectionKey,
          ver,
          fileToUpload,
          (loaded, total) => {
            if (
              mountedRef.current &&
              connectionScopeRef.current === params.scope &&
              connectionGenRef.current === opGen
            ) {
              setUploadProgressState({
                scope: params.scope,
                gen: opGen,
                token: opToken,
                origin: 'inline',
                loaded,
                total,
              });
            }
          }
        );
        if (
          !mountedRef.current ||
          connectionScopeRef.current !== params.scope ||
          connectionGenRef.current !== opGen
        ) {
          if (
            autoActivateTargetRef.current?.scope === params.scope &&
            autoActivateTargetRef.current?.gen === opGen
          ) {
            autoActivateTargetRef.current = null;
          }
          if (mountedRef.current) {
            setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
            setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
          }
          return;
        }
        setInlineUploadFile((prev) => (prev === fileToUpload ? null : prev));
        setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
      } else {
        if (chosenSource === 'cdn' && !isValidHttpsCDNPrefix(chosenPrefix)) {
          autoActivateTargetRef.current = null;
          setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
          return;
        }
        nextSelf = await prepareManagerSlot(gate.connectionBase, gate.connectionKey, {
          version: ver,
          source: chosenSource,
          ...(chosenSource === 'cdn' ? { cdn_prefix: chosenPrefix } : {}),
        });
      }
      if (
        !mountedRef.current ||
        connectionScopeRef.current !== params.scope ||
        connectionGenRef.current !== opGen
      ) {
        if (
          autoActivateTargetRef.current?.scope === params.scope &&
          autoActivateTargetRef.current?.gen === opGen
        ) {
          autoActivateTargetRef.current = null;
        }
        if (mountedRef.current) {
          setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
          setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
        }
        return;
      }
      const accepted = applyLiveSelfUpdate(obs, nextSelf);
      const op = nextSelf.prepare_operation;
      if (isInProgressPhase(op?.phase)) {
        preparePollOpIdRef.current = op?.id ?? null;
        setActivePrepareWatch(true);
      } else if (op?.phase === 'failed') {
        autoActivateTargetRef.current = null;
        preparePollOpIdRef.current = null;
        setActivePrepareWatch(false);
        setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
        setSlotError({
          code: op.error_code || 'prepare_failed',
          message: op.error_code || 'Slot prepare failed',
        });
      } else {
        preparePollOpIdRef.current = null;
        setActivePrepareWatch(false);
        setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
        const opMatchesTarget = !op?.target_version || op.target_version === ver;
        const prepareExplicitlySucceeded = isUploadMode
          ? (!op || op.phase === 'succeeded') && opMatchesTarget
          : op?.phase === 'succeeded' && opMatchesTarget;
        const capturedAutoTarget = autoActivateTargetRef.current;
        autoActivateTargetRef.current = null;
        if (prepareExplicitlySucceeded && nextSelf.staged_slots.includes(ver)) {
          if (accepted) {
            setManualRollbackSuppressed((prev) => (prev?.version === ver ? null : prev));
            setOptimisticStagedState({ scope: params.scope, gen: opGen, version: ver });
            await refresh();
            if (
              mountedRef.current &&
              capturedAutoTarget &&
              capturedAutoTarget.scope === liveActivationGateRef.current.scope &&
              capturedAutoTarget.gen === liveActivationGateRef.current.gen &&
              capturedAutoTarget.gen === connectionGenRef.current &&
              capturedAutoTarget.version === ver &&
              !liveActivationGateRef.current.locked
            ) {
              await executeSlotActivation(ver, capturedAutoTarget.scope, capturedAutoTarget.gen);
            }
          }
        } else if (op?.phase === 'succeeded') {
          setOptimisticStagedState((prev) =>
            prev?.scope === params.scope && prev.version === ver ? null : prev
          );
          await refresh();
        }
      }
    } catch (err) {
      if (
        autoActivateTargetRef.current?.scope === params.scope &&
        autoActivateTargetRef.current?.gen === opGen
      ) {
        autoActivateTargetRef.current = null;
      }
      if (!mountedRef.current) return;
      setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
      setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
      if (connectionScopeRef.current === params.scope && connectionGenRef.current === opGen) {
        setSlotError(extractErrorState(err));
      }
    }
  };

  const runOfflineUpload = async (params: {
    scope: string;
    version: string;
    file: File;
    autoActivate: boolean;
  }) => {
    const gate = liveActivationGateRef.current;
    if (
      !mountedRef.current ||
      !gate.hasConnection ||
      !selfUpdateSupported ||
      gate.locked ||
      slotBusy ||
      gate.scope !== params.scope ||
      !params.file ||
      params.file.size <= 0 ||
      params.file.size > MANAGER_SLOT_MAX_UPLOAD_BYTES ||
      !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(params.version)
    ) {
      return;
    }
    const ver = params.version;
    const fileToUpload = params.file;
    const obs = beginSelfObservation();
    setSlotError(null);
    setSlotCompletedState((prev) => (prev?.scope === params.scope ? null : prev));
    setReconnectTimedOutScope((prev) => (prev === params.scope ? null : prev));
    const opGen = gate.gen;
    const opToken = ++localSlotOpSeqRef.current;
    preparePollTargetRef.current = ver;
    autoActivateTargetRef.current = params.autoActivate
      ? { scope: params.scope, gen: opGen, version: ver }
      : null;
    setSlotBusyOp({ scope: params.scope, gen: opGen, token: opToken });
    try {
      const uploadOrigin = params.autoActivate ? 'offline_activate' : 'offline_stage';
      setUploadProgressState({
        scope: params.scope,
        gen: opGen,
        token: opToken,
        origin: uploadOrigin,
        loaded: 0,
        total: fileToUpload.size,
      });
      const nextSelf = await uploadManagerSlot(
        gate.connectionBase,
        gate.connectionKey,
        ver,
        fileToUpload,
        (loaded, total) => {
          if (
            mountedRef.current &&
            connectionScopeRef.current === params.scope &&
            connectionGenRef.current === opGen
          ) {
            setUploadProgressState({
              scope: params.scope,
              gen: opGen,
              token: opToken,
              origin: uploadOrigin,
              loaded,
              total,
            });
          }
        }
      );
      if (
        !mountedRef.current ||
        connectionScopeRef.current !== params.scope ||
        connectionGenRef.current !== opGen
      ) {
        if (
          autoActivateTargetRef.current?.scope === params.scope &&
          autoActivateTargetRef.current?.gen === opGen
        ) {
          autoActivateTargetRef.current = null;
        }
        if (mountedRef.current) {
          setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
          setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
        }
        return;
      }
      setOfflineFile((prev) => (prev === fileToUpload ? null : prev));
      setOfflineVersion((prev) => (prev.trim() === ver ? '' : prev));
      setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
      const accepted = applyLiveSelfUpdate(obs, nextSelf);
      const op = nextSelf.prepare_operation;
      if (isInProgressPhase(op?.phase)) {
        preparePollOpIdRef.current = op?.id ?? null;
        setActivePrepareWatch(true);
      } else if (op?.phase === 'failed') {
        autoActivateTargetRef.current = null;
        preparePollOpIdRef.current = null;
        setActivePrepareWatch(false);
        setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
        setSlotError({
          code: op.error_code || 'prepare_failed',
          message: op.error_code || 'Slot prepare failed',
        });
      } else {
        preparePollOpIdRef.current = null;
        setActivePrepareWatch(false);
        setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
        const opMatchesTarget = !op?.target_version || op.target_version === ver;
        const capturedAutoTarget = autoActivateTargetRef.current;
        autoActivateTargetRef.current = null;
        if (
          (!op || op.phase === 'succeeded') &&
          opMatchesTarget &&
          nextSelf.staged_slots.includes(ver)
        ) {
          if (accepted) {
            setManualRollbackSuppressed((prev) => (prev?.version === ver ? null : prev));
            setOptimisticStagedState({ scope: params.scope, gen: opGen, version: ver });
            await refresh();
            if (
              mountedRef.current &&
              capturedAutoTarget &&
              capturedAutoTarget.scope === liveActivationGateRef.current.scope &&
              capturedAutoTarget.gen === liveActivationGateRef.current.gen &&
              capturedAutoTarget.gen === connectionGenRef.current &&
              capturedAutoTarget.version === ver &&
              !liveActivationGateRef.current.locked
            ) {
              setDrawerOpen(false);
              await executeSlotActivation(ver, capturedAutoTarget.scope, capturedAutoTarget.gen);
            }
          }
        } else if (op?.phase === 'succeeded') {
          setOptimisticStagedState((prev) =>
            prev?.scope === params.scope && prev.version === ver ? null : prev
          );
          await refresh();
        }
      }
    } catch (err) {
      if (
        autoActivateTargetRef.current?.scope === params.scope &&
        autoActivateTargetRef.current?.gen === opGen
      ) {
        autoActivateTargetRef.current = null;
      }
      if (!mountedRef.current) return;
      setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
      setUploadProgressState((prev) => (prev?.token === opToken ? null : prev));
      if (connectionScopeRef.current === params.scope && connectionGenRef.current === opGen) {
        setSlotError(extractErrorState(err));
      }
    }
  };

  const handleOfflineUpload = (options?: { autoActivate?: boolean }) => {
    if (
      !hasConnection ||
      !selfUpdateSupported ||
      mutationLocked ||
      !offlineFile ||
      offlineUploadErrorKey ||
      !offlineVersionValid
    ) {
      return;
    }
    if (options?.autoActivate) {
      setConfirmation({
        kind: 'update_now',
        scope: connectionScope,
        version: offlineVersionTrimmed,
        origin: 'offline_drawer',
        sourceMode: 'upload',
        cdnPrefix: '',
        uploadFile: offlineFile,
      });
      return;
    }
    void runOfflineUpload({
      scope: connectionScope,
      version: offlineVersionTrimmed,
      file: offlineFile,
      autoActivate: false,
    });
  };

  const handleDeleteStaged = useCallback(
    async (version: string): Promise<boolean> => {
      const isProtected = stagedSlotItems.some(
        (item) => item.version === version && (item.isRunning || item.isProtected)
      );
      if (!hasConnection || mutationLocked || isProtected) {
        return false;
      }
      const deleteScope = connectionScope;
      const deleteGen = connectionGen;
      setSlotError(null);
      const obs = beginSelfObservation();
      try {
        const nextSelf = await deleteManagerStagedSlot(
          connectionBase,
          connectionKey,
          version
        );
        if (
          !mountedRef.current ||
          connectionScopeRef.current !== deleteScope ||
          connectionGenRef.current !== deleteGen
        ) {
          return false;
        }
        setOptimisticStagedState((prev) =>
          prev?.scope === deleteScope && prev.version === version ? null : prev
        );
        setManualRollbackSuppressed((prev) => (prev?.version === version ? null : prev));
        applyLiveSelfUpdate(obs, nextSelf);
        await refresh();
        return true;
      } catch (err) {
        if (
          mountedRef.current &&
          connectionScopeRef.current === deleteScope &&
          connectionGenRef.current === deleteGen
        ) {
          setSlotError(extractErrorState(err));
        }
        return false;
      }
    },
    [
      hasConnection,
      connectionBase,
      connectionKey,
      connectionScope,
      connectionGen,
      mutationLocked,
      stagedSlotItems,
      refresh,
      beginSelfObservation,
      applyLiveSelfUpdate,
    ]
  );

  const handleRecheckAmbiguousSwitch = useCallback(async () => {
    if (!ambiguousSwitchRef.current || ambiguousRefreshingRef.current) return;
    ambiguousRefreshingRef.current = true;
    setAmbiguousRefreshing(true);
    try {
      let verifiedStatus: UpdateStatus | undefined;
      let accepted = false;
      if (hasConnection) {
        const obs = beginSelfObservation();
        try {
          verifiedStatus = await fetchManagerUpdateStatus(connectionBase, connectionKey);
          accepted = applyLiveSelfUpdate(obs, verifiedStatus?.self_update, verifiedStatus?.current_version);
        } catch {
          return;
        }
      }
      let refreshThrew = false;
      try {
        await refresh();
      } catch {
        refreshThrew = true;
      }
      if (refreshThrew || errorRef.current) {
        return;
      }
      const latestAcceptedSelf = readLatestVerifiedSelf() ?? verifiedStatus?.self_update;
      const current = ambiguousSwitchRef.current;
      if (
        accepted &&
        current &&
        current.scope === connectionScopeRef.current &&
        verifiedStatus &&
        isVerifiedAmbiguousTerminal(current, latestAcceptedSelf, verifiedStatus.current_version)
      ) {
        if (
          current.action === 'rollback' &&
          current.sourceSlot &&
          latestAcceptedSelf?.state !== 'recovery_required'
        ) {
          setManualRollbackSuppressed({
            scope: current.scope,
            version: current.sourceSlot,
          });
          setOptimisticStagedState((prev) =>
            prev?.scope === current.scope && prev.version === current.sourceSlot ? null : prev
          );
        }
        setAmbiguousSwitchState((prev) => (prev?.scope === current.scope ? null : prev));
        setReconnectTimedOutScope((prev) => (prev === current.scope ? null : prev));
        setSlotError(null);
      }
    } finally {
      ambiguousRefreshingRef.current = false;
      setAmbiguousRefreshing(false);
    }
  }, [
    hasConnection,
    connectionBase,
    connectionKey,
    refresh,
    isVerifiedAmbiguousTerminal,
    beginSelfObservation,
    applyLiveSelfUpdate,
    readLatestVerifiedSelf,
  ]);

  useEffect(() => {
    recheckAmbiguousSwitchRef.current = handleRecheckAmbiguousSwitch;
  }, [handleRecheckAmbiguousSwitch]);

  const handleChangeChannel = useCallback(
    async (nextChannel: UpdateChannel) => {
      if (
        recoveryLocked ||
        ambiguousLocked ||
        slotBusy ||
        switchSubmitting ||
        inFocusedTrialOrReconnect
      ) {
        return;
      }
      await setChannel(nextChannel);
    },
    [
      recoveryLocked,
      ambiguousLocked,
      slotBusy,
      switchSubmitting,
      inFocusedTrialOrReconnect,
      setChannel,
    ]
  );

  const activeConfirmation = confirmation?.scope === connectionScope ? confirmation : null;
  const confirmationAllowed = Boolean(
    activeConfirmation &&
      hasConnection &&
      !mutationLocked &&
      (activeConfirmation.kind === 'update_now'
        ? activeConfirmation.origin === 'offline_drawer'
          ? selfUpdateSupported &&
            Boolean(activeConfirmation.uploadFile) &&
            activeConfirmation.uploadFile!.size > 0 &&
            activeConfirmation.uploadFile!.size <= MANAGER_SLOT_MAX_UPLOAD_BYTES
          : directSlotUpgradeReady &&
            targetVersion === activeConfirmation.version &&
            (activeConfirmation.sourceMode === 'github' ||
              (activeConfirmation.sourceMode === 'cdn' &&
                isValidHttpsCDNPrefix(activeConfirmation.cdnPrefix)) ||
              (activeConfirmation.sourceMode === 'upload' &&
                Boolean(activeConfirmation.uploadFile) &&
                activeConfirmation.uploadFile!.size > 0 &&
                activeConfirmation.uploadFile!.size <= MANAGER_SLOT_MAX_UPLOAD_BYTES))
        : activeConfirmation.kind === 'activate'
          ? stagedSlots.includes(activeConfirmation.version)
          : activeSelfUpdate?.active_slot === activeConfirmation.activeSlot &&
            activeSelfUpdate?.rollback_target_version === activeConfirmation.targetVersion &&
            activeSelfUpdate.rollback_available &&
            activeSelfUpdate.rollback_same_schema)
  );

  const handleConfirmAction = async () => {
    if (!activeConfirmation || !confirmationAllowed) return;
    const action = activeConfirmation;
    setConfirmation(null);
    if (action.kind === 'update_now') {
      if (action.origin === 'offline_drawer') {
        if (!action.uploadFile) return;
        setDrawerOpen(false);
        await runOfflineUpload({
          scope: action.scope,
          version: action.version,
          file: action.uploadFile,
          autoActivate: true,
        });
      } else {
        await handlePrepare({
          scope: action.scope,
          version: action.version,
          sourceMode: action.sourceMode,
          cdnPrefix: action.cdnPrefix,
          uploadFile: action.uploadFile,
          autoActivate: true,
        });
      }
      return;
    }
    if (action.kind === 'activate') {
      await executeSlotActivation(action.version, action.scope);
      return;
    }
    const gate = liveActivationGateRef.current;
    if (!mountedRef.current || !gate.hasConnection || gate.locked || gate.scope !== action.scope) {
      return;
    }
    const requestAttemptId = createSlotAttemptId();
    const opGen = gate.gen;
    const opToken = ++localSlotOpSeqRef.current;
    const isCurrentSwitchOwner = () =>
      mountedRef.current &&
      connectionScopeRef.current === action.scope &&
      connectionGenRef.current === opGen &&
      switchSubmittingSyncOpRef.current?.token === opToken;
    switchSubmittingSyncOpRef.current = { scope: action.scope, gen: opGen, token: opToken };
    liveActivationGateRef.current = { ...gate, locked: true };
    setSlotError(null);
    setSlotCompletedState((prev) => (prev?.scope === action.scope ? null : prev));
    setReconnectTimedOutScope((prev) => (prev === action.scope ? null : prev));
    setSwitchSubmittingOp({ scope: action.scope, gen: opGen, token: opToken });
    setSlotBusyOp({ scope: action.scope, gen: opGen, token: opToken });
    try {
      const res = await rollbackManagerSlot(
        gate.connectionBase,
        gate.connectionKey,
        action.activeSlot,
        requestAttemptId
      );
      if (!isCurrentSwitchOwner()) {
        return;
      }
      const normalizedRollbackTarget =
        typeof res.target_version === 'string' ? res.target_version.trim() : '';
      if (res.accepted !== true || !normalizedRollbackTarget) {
        throw new ManagerSelfUpdateError(
          'invalid_response',
          'Slot rollback response is missing valid acceptance fields',
          202
        );
      }
      if (!res.legacy_fallback && res.attempt_id !== requestAttemptId) {
        throw new ManagerSelfUpdateError(
          'invalid_response',
          'Slot rollback response attempt_id did not match submitted request',
          202
        );
      }
      const effectiveAttemptId = res.legacy_fallback ? res.attempt_id || '' : requestAttemptId;
      setManualRollbackSuppressed({
        scope: action.scope,
        version: action.activeSlot,
      });
      setOptimisticStagedState((prev) =>
        prev?.scope === action.scope && prev.version === action.activeSlot ? null : prev
      );
      setNowMs(Date.now());
      setReconnectState({
        scope: action.scope,
        action: 'rollback',
        targetVersion: normalizedRollbackTarget,
        rolledBackFromSlot: action.activeSlot,
        attemptId: effectiveAttemptId,
        legacyNoAttemptId: Boolean(
          res.legacy_fallback === true &&
            res.accepted === true &&
            normalizedRollbackTarget &&
            !effectiveAttemptId
        ),
        startedAt: Date.now(),
        trialTimeoutSeconds: res.trial_timeout_seconds ?? 60,
        phase: 'polling',
      });
    } catch (err) {
      if (!isCurrentSwitchOwner()) {
        return;
      }
      if (!isExplicitServerRejection(err)) {
        setAmbiguousSwitchState({
          scope: action.scope,
          action: 'rollback',
          targetVersion: action.targetVersion,
          sourceSlot: action.activeSlot,
          attemptId: requestAttemptId,
        });
      }
      setSlotError(extractErrorState(err));
    } finally {
      if (switchSubmittingSyncOpRef.current?.token === opToken) {
        switchSubmittingSyncOpRef.current = null;
      }
      if (mountedRef.current) {
        setSwitchSubmittingOp((prev) => (prev?.token === opToken ? null : prev));
        setSlotBusyOp((prev) => (prev?.token === opToken ? null : prev));
      }
    }
  };

  // Dual-check handler for PageControlBar primary button with per-product in-flight guards.
  const canCheckCPAMP = Boolean(available && !mutationLocked);
  const canCheckCPA = Boolean(
    cpa.available && cpa.status?.mode !== 'external' && cpa.canCheck && !cpaMutationLocked
  );
  const cpampCheckBusy = busy || globalChecking.cpamp;
  const cpaCheckBusy = cpa.busy || globalChecking.cpa;
  const canStartCPAMPCheck = Boolean(canCheckCPAMP && !cpampCheckBusy);
  const canStartCPACheck = Boolean(canCheckCPA && !cpaCheckBusy);
  const hasIdleCheckableTarget = canStartCPAMPCheck || canStartCPACheck;
  const cpaCheckingEligible = Boolean(
    cpa.available && cpa.status?.mode !== 'external' && cpaCheckBusy && !cpaMutationLocked
  );
  const checkingAll =
    !hasIdleCheckableTarget &&
    Boolean((canCheckCPAMP && cpampCheckBusy) || cpaCheckingEligible);
  const checkAllDisabled = !hasIdleCheckableTarget;

  const handleCheckAll = async () => {
    if (checkAllDisabled) return;
    const tasks: Promise<unknown>[] = [];
    if (canStartCPAMPCheck && !globalCheckingRef.current.cpamp) {
      globalCheckingRef.current.cpamp = true;
      setGlobalChecking((prev) => ({ ...prev, cpamp: true }));
      tasks.push(
        Promise.resolve()
          .then(() => check())
          .finally(() => {
            globalCheckingRef.current.cpamp = false;
            setGlobalChecking((prev) => ({ ...prev, cpamp: false }));
          })
      );
    }
    if (canStartCPACheck && !globalCheckingRef.current.cpa) {
      globalCheckingRef.current.cpa = true;
      setGlobalChecking((prev) => ({ ...prev, cpa: true }));
      tasks.push(
        Promise.resolve()
          .then(() => cpa.check())
          .finally(() => {
            globalCheckingRef.current.cpa = false;
            setGlobalChecking((prev) => ({ ...prev, cpa: false }));
          })
      );
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  };

  // CPAMP Card Drag-and-Drop for .tar.gz offline install.
  const canDropOfflineOnCard = Boolean(
    available && selfUpdateSupported && !mutationLocked
  );

  const handleCardDragOver = (event: DragEvent<HTMLElement>) => {
    if (!canDropOfflineOnCard) return;
    event.preventDefault();
    setCardDragActive(true);
  };

  const handleCardDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setCardDragActive(false);
    }
  };

  const handleCardDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setCardDragActive(false);
    if (!canDropOfflineOnCard) return;
    const dropped = event.dataTransfer?.files?.[0] ?? null;
    if (!dropped || !dropped.name.toLowerCase().endsWith('.tar.gz')) return;
    handleSelectOfflineFile(dropped);
    openDrawer('offline');
  };

  const handleCopyRecoveryInline = async () => {
    const ok = await copyToClipboard(RECOVERY_RESTORE_COMMAND);
    setRecoveryCopyState(ok ? 'copied' : 'copy_failed');
    if (recoveryCopyTimerRef.current !== undefined) {
      globalThis.clearTimeout(recoveryCopyTimerRef.current);
    }
    recoveryCopyTimerRef.current = globalThis.setTimeout(() => {
      recoveryCopyTimerRef.current = undefined;
      setRecoveryCopyState('idle');
    }, 1800) as unknown as number;
  };

  // Status tones & pills.
  const checkErrorKind = failed
    ? classifyCheckError(status ?? null, error ? errorCode : null)
    : null;
  // First-run unpublished channel index (no prior cached check, Go backend emits stale: true when last_success_at is zero).
  const isBenignChannelUnpublished = Boolean(
    failed && !error && checkErrorKind === 'index_not_found' && !checkedTime
  );
  const actionableCPAMPStale = Boolean(
    stale &&
      state !== 'unknown_version' &&
      !isUnknownVersionFailure &&
      (state !== 'never_checked' || Boolean(checkedTime)) &&
      !isBenignChannelUnpublished
  );
  const actionableCPAMPFailure = Boolean(
    (failed && !isBenignChannelUnpublished) || actionableCPAMPStale
  );
  const cpampHasWarning = Boolean(
    actionableCPAMPFailure || slotError || reconnectTimedOut || showTrialRollbackBanner
  );
  const cpaCheckedAt = cpa.status?.last_success_at ? new Date(cpa.status.last_success_at) : null;
  const hasCPAPriorCache = Boolean(
    cpaCheckedAt &&
      Number.isFinite(cpaCheckedAt.getTime()) &&
      cpaCheckedAt.getUTCFullYear() > 1
  );
  const actionableCPAStale = Boolean(
    cpa.status?.mode !== 'external' &&
      cpa.status?.stale &&
      cpa.status?.state !== 'unknown_version' &&
      (cpa.status?.state !== 'never_checked' || hasCPAPriorCache)
  );
  const cpaHasWarning = Boolean(
    cpa.statusError ||
      (cpa.status?.mode !== 'external' &&
        (Boolean(cpa.status?.last_error) ||
          actionableCPAStale ||
          Boolean(cpa.storageError) ||
          ['outcome_unknown', 'not_found', 'context_changed', 'confirmed_failed'].includes(
            cpa.stage
          )))
  );
  const cpampLiveProgressActive = Boolean(
    preparingAsync || uploadProgress || switchSubmitting || inFocusedTrialOrReconnect
  );
  const cpampUpdating = Boolean(cpampLiveProgressActive || (slotBusy && !activeConfirmation));
  const cpaUpdating = Boolean(
    cpa.status?.mode !== 'external' &&
      cpa.unresolved &&
      ['submitting', 'accepted', 'running'].includes(cpa.stage)
  );
  const cpaPreparedWaiting = Boolean(
    cpa.status?.mode !== 'external' && cpa.stage === 'prepared'
  );
  const availableUpdateCount =
    Number(Boolean((state === 'update_available' && info) || readyToActivateVersion)) +
    Number(cpa.status?.state === 'update_available' || cpaPreparedWaiting);
  const showControlSummary = Boolean(
    status ||
      cpa.status ||
      recoveryRequired ||
      ambiguousLocked ||
      cpampUpdating ||
      cpaUpdating
  );
  const cpampHealthyOrBenign =
    state === 'up_to_date' ||
    state === 'ahead_of_channel' ||
    isBenignChannelUnpublished ||
    Boolean(slotCompleted);
  const cpaHealthyOrAbsent =
    !cpa.available ||
    cpa.status?.mode === 'external' ||
    cpa.status?.state === 'up_to_date' ||
    cpa.status?.state === 'ahead_of_stable';

  const overallControl: {
    tone: 'is-danger' | 'is-warning' | 'is-info' | 'is-success' | 'is-neutral';
    label: string;
  } = recoveryRequired
    ? { tone: 'is-danger', label: t('manager_updates.slot_recovery_required_title') }
    : ambiguousLocked
      ? { tone: 'is-warning', label: t('manager_updates.slot_switch_ambiguous_title') }
      : cpampUpdating
        ? {
            tone: 'is-info',
            label: t(
              reconnect?.action === 'rollback'
                ? 'manager_updates.control_summary_rolling_back_cpamp'
                : 'manager_updates.control_summary_updating_cpamp'
            ),
          }
        : cpaUpdating
          ? { tone: 'is-info', label: t('manager_updates.control_summary_updating_cpa') }
          : cpampHasWarning || cpaHasWarning
            ? { tone: 'is-warning', label: t('manager_updates.control_summary_check_attention') }
            : availableUpdateCount > 0
              ? {
                  tone: 'is-info',
                  label: t('manager_updates.control_summary_updates_available', {
                    count: availableUpdateCount,
                  }),
                }
              : cpampHealthyOrBenign && cpaHealthyOrAbsent
                ? { tone: 'is-success', label: t('manager_updates.control_summary_all_normal') }
                : { tone: 'is-neutral', label: t('manager_updates.not_checked_short') };
  const overallStatusTone = overallControl.tone;
  const controlSummaryLabel = overallControl.label;

  const latestCheckedDate = (() => {
    const validCPAMP =
      checkedAt && Number.isFinite(checkedAt.getTime()) && checkedAt.getUTCFullYear() > 1
        ? checkedAt
        : null;
    const validCPA =
      cpa.status?.mode !== 'external' && hasCPAPriorCache && cpaCheckedAt ? cpaCheckedAt : null;
    if (validCPAMP && validCPA) {
      return validCPAMP.getTime() >= validCPA.getTime() ? validCPAMP : validCPA;
    }
    return validCPAMP || validCPA;
  })();
  const latestCheckedTime = latestCheckedDate
    ? formatDateTime(latestCheckedDate, i18n.language)
    : '';

  const cardStatusTone = recoveryRequired
    ? 'is-danger'
    : cpampUpdating
      ? 'is-info'
      : ambiguousLocked
        ? 'is-warning'
        : state === 'update_available' && info
          ? 'is-info'
          : readyToActivateVersion
            ? 'is-info'
            : slotCompleted
              ? 'is-success'
              : isBenignChannelUnpublished
                ? 'is-success'
                : actionableCPAMPFailure
                  ? 'is-warning'
                  : !available || !status
                    ? 'is-neutral'
                    : state === 'up_to_date'
                      ? 'is-success'
                      : 'is-neutral';

  const drawerStatusTone: DrawerStatusTone =
    cardStatusTone === 'is-danger'
      ? 'danger'
      : cardStatusTone === 'is-info'
        ? 'info'
        : cardStatusTone === 'is-warning'
          ? 'warning'
          : cardStatusTone === 'is-success'
            ? 'success'
            : 'neutral';

  const focusedTargetVersion =
    reconnect?.targetVersion ||
    activePrepareOp?.target_version ||
    preparePollTargetRef.current ||
    activeSelfUpdate?.active_slot ||
    targetVersion ||
    status?.current_version ||
    '';

  const cardStatusLabel = recoveryRequired
    ? t('manager_updates.slot_recovery_required_title')
    : cpampUpdating
      ? t(
          inTrialPhase
            ? 'manager_updates.pipeline_state_verifying_trial'
            : 'manager_updates.badge_updating'
        )
      : ambiguousLocked
        ? t('manager_updates.badge_attention')
        : state === 'update_available' && info
          ? t('manager_updates.available_badge')
          : readyToActivateVersion
            ? t('manager_updates.badge_staged_ready')
            : slotCompleted || isBenignChannelUnpublished || state === 'up_to_date'
              ? t('manager_updates.badge_latest')
              : actionableCPAMPFailure
                ? t('manager_updates.badge_attention')
                : !available || !status
                  ? t('manager_updates.badge_pending')
                  : state === 'ahead_of_channel'
                    ? t('manager_updates.badge_ahead')
                    : state === 'unknown_version'
                      ? t('manager_updates.badge_dev')
                      : t('manager_updates.badge_pending');

  // Progress bar UI shared with offline drawer during manual stage-only upload.
  const progressBox = (() => {
    if (uploadProgress) {
      const pct =
        uploadProgress.total > 0
          ? Math.min(100, Math.round((uploadProgress.loaded / uploadProgress.total) * 100))
          : null;
      return {
        label: t('manager_updates.slot_progress_uploading'),
        pct,
        loaded: uploadProgress.loaded,
        total: uploadProgress.total,
      };
    }
    if (preparingAsync && activePrepareOp) {
      const phaseKey =
        activePrepareOp.phase === 'downloading'
          ? 'manager_updates.slot_progress_downloading'
          : activePrepareOp.phase === 'verifying'
            ? 'manager_updates.slot_progress_verifying'
            : activePrepareOp.phase === 'staging'
              ? 'manager_updates.slot_progress_staging'
              : 'manager_updates.slot_progress_downloading';
      const total = activePrepareOp.total_bytes ?? 0;
      const done = activePrepareOp.received_bytes ?? 0;
      const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
      return { label: t(phaseKey), pct, loaded: done, total };
    }
    return null;
  })();

  const slotProgressUI = progressBox && (
    <div className={styles.progressBox} role="status" aria-live="polite">
      <div className={styles.progressMeta}>
        <span>{progressBox.label}</span>
        <span className={styles.tabularValue}>
          {progressBox.total > 0
            ? `${progressBox.pct}% · ${formatMB(progressBox.loaded)} / ${formatMB(progressBox.total)}`
            : ''}
        </span>
      </div>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressBox.pct ?? undefined}
      >
        <div
          className={`${styles.progressFill} ${
            progressBox.pct === null ? styles['is-indeterminate'] : ''
          }`}
          style={progressBox.pct !== null ? { width: `${progressBox.pct}%` } : undefined}
        />
      </div>
    </div>
  );

  const slotErrorGuidance = slotError
    ? resolveSelfUpdateErrorGuidance(slotError.code, slotError.message, t)
    : null;

  const isRollbackReconnect = reconnect?.action === 'rollback';
  const displayRunningVersion = effectiveRunningVersion || currentVersion;
  const runningReleaseUrl = buildDashboardVersionReleaseURL(
    'manager',
    effectiveRunningVersion || status?.current_version
  );
  const channelOptions = CHANNELS.map((c) => ({
    value: c,
    label:
      c === 'auto' && channel !== 'auto'
        ? t('manager_updates.auto_effective', { channel: t('manager_updates.' + channel) })
        : t('manager_updates.' + c),
  }));
  const canShowOfflineAction = Boolean(selfUpdateSupported && available);
  const language = i18n.language.startsWith('zh') ? 'zh' : 'en';
  const infoSummary = info
    ? (info.content.summary[language] || info.content.summary.en || '').trim() ||
      extractSummaryFallback(info.content.notes[language] || info.content.notes.en || '')
    : '';
  const blockedByMigration = Boolean(
    info &&
      (info.update.breaking ||
        info.update.migration_required ||
        status?.upgrade_action === 'migration_guide')
  );
  const stageLabel =
    info && ['stable', 'rc', 'beta'].includes(info.release.stage)
      ? t('manager_updates.' + info.release.stage)
      : info?.release.stage || '';
  const matchedSlotAssetSize = matchedSlotAsset?.size ?? 0;

  const showRollbackControl = Boolean(
    activeSelfUpdate?.active_slot &&
      activeSelfUpdate.state !== 'trial' &&
      !cpampLiveProgressActive &&
      activeSelfUpdate.rollback_available &&
      activeSelfUpdate.rollback_same_schema &&
      activeSelfUpdate.rollback_target_version
  );
  const showSchemaBlockedControl = Boolean(
    activeSelfUpdate?.active_slot &&
      activeSelfUpdate.state !== 'trial' &&
      !cpampLiveProgressActive &&
      !activeSelfUpdate.rollback_same_schema
  );

  const completedVersionTag = normalizeDashboardReleaseTag(
    effectiveRunningVersion || slotCompleted?.version
  );
  const currentPanelTag = normalizeDashboardReleaseTag(panelVersion);
  const panelNeedsReload = Boolean(
    completedVersionTag && currentPanelTag && completedVersionTag !== currentPanelTag
  );
  const suppressChannelCheckError = Boolean(
    readyToActivateVersion ||
      preparingAsync ||
      uploadProgress ||
      slotCompleted ||
      showTrialRollbackBanner ||
      ambiguousSwitch
  );

  const showClassifiedError = Boolean(
    !recoveryRequired && failed && !isBenignChannelUnpublished && !suppressChannelCheckError && !info
  );
  const showStagedCallout =
    !recoveryRequired && !cpampLiveProgressActive && Boolean(readyToActivateVersion);
  const showAvailableCallout =
    !recoveryRequired && !cpampLiveProgressActive && !readyToActivateVersion && Boolean(info);
  const showStandaloneStaleNote = Boolean(
    !recoveryRequired &&
      !cpampLiveProgressActive &&
      !showStagedCallout &&
      !showAvailableCallout &&
      !showClassifiedError &&
      actionableCPAMPStale
  );

  const hasCPAMPInset = Boolean(
    recoveryRequired ||
      showTrialRollbackBanner ||
      slotCompleted ||
      ambiguousSwitch ||
      slotErrorGuidance ||
      (reconnectTimedOut && !ambiguousSwitch) ||
      cpampLiveProgressActive ||
      showStagedCallout ||
      showAvailableCallout ||
      showClassifiedError ||
      showStandaloneStaleNote
  );

  const cpampTransitionTarget = cpampLiveProgressActive
    ? focusedTargetVersion
    : readyToActivateVersion || targetVersion || '';
  const showCPAMPTransition = Boolean(
    cpampTransitionTarget &&
      displayRunningVersion &&
      cpampTransitionTarget !== displayRunningVersion &&
      (cpampLiveProgressActive || showStagedCallout || showAvailableCallout)
  );

  const cpampSubtitle = (() => {
    if (!available) return t('manager_updates.unavailable');
    if (!status) return t('manager_updates.loading');
    const parts: string[] = [t('manager_updates.' + channel)];
    parts.push(
      selfUpdateSupported
        ? status.deployment_variant === 'native'
          ? t('manager_updates.plaque_mode_native')
          : t('manager_updates.plaque_mode_managed')
        : t('manager_updates.plaque_mode_standard')
    );
    if (runningSlot && baseImageVersion && runningSlot !== baseImageVersion) {
      parts.push(t('manager_updates.plaque_base_slot_note', { version: baseImageVersion }));
    }
    if (!cpampLiveProgressActive && !showStagedCallout && !showAvailableCallout) {
      if (showSchemaBlockedControl) {
        parts.push(t('manager_updates.footer_status_schema_blocked'));
      } else if (isBenignChannelUnpublished) {
        parts.push(t('manager_updates.plaque_channel_no_newer'));
      } else if (state === 'up_to_date') {
        parts.push(t('manager_updates.up_to_date'));
      } else if (state === 'ahead_of_channel') {
        parts.push(t('manager_updates.ahead_of_channel'));
      } else if (state === 'no_candidate') {
        parts.push(t('manager_updates.no_candidate'));
      } else if (state === 'unknown_version' || isUnknownVersionFailure) {
        parts.push(t('manager_updates.unknown_version_hint'));
      } else if (state === 'never_checked' && !checkedTime && !failed) {
        parts.push(t('manager_updates.not_checked'));
      }
      if (!selfUpdateSupported) {
        parts.push(t('manager_updates.footer_status_unsupported'));
      }
    }
    return parts.join(' · ');
  })();

  const trialTotalSeconds = reconnect?.trialTimeoutSeconds ?? 60;
  const cpampProgressPct =
    progressBox && progressBox.pct !== null
      ? progressBox.pct
      : inTrialPhase && trialRemainingSeconds !== null
        ? Math.min(
            100,
            Math.max(
              8,
              Math.round(
                ((trialTotalSeconds - trialRemainingSeconds) / Math.max(1, trialTotalSeconds)) * 100
              )
            )
          )
        : null;

  const cpampLiveLabel = inFocusedTrialOrReconnect
    ? isRollbackReconnect
      ? t('manager_updates.slot_rollback_reconnecting_title', { version: focusedTargetVersion })
      : inTrialPhase
        ? trialRemainingSeconds !== null
          ? t('manager_updates.slot_reconnecting_trial_countdown', {
              version: focusedTargetVersion,
              seconds: trialRemainingSeconds,
            })
          : t('manager_updates.slot_reconnecting_trial', { version: focusedTargetVersion })
        : `${t('manager_updates.slot_reconnecting_title', { version: focusedTargetVersion })} · ${t('manager_updates.slot_reconnecting_exec')}`
    : progressBox
      ? progressBox.label
      : t('manager_updates.slot_reconnecting_exec');

  const cpampLiveStat =
    progressBox && progressBox.total > 0
      ? `${formatMB(progressBox.loaded)} / ${formatMB(progressBox.total)} · ${progressBox.pct}%`
      : inTrialPhase && trialRemainingSeconds !== null
        ? t('manager_updates.pipeline_state_trial_countdown', { seconds: trialRemainingSeconds })
        : '';

  const confirmationVersion =
    activeConfirmation?.kind === 'rollback'
      ? activeConfirmation.targetVersion
      : (activeConfirmation?.version ?? '');
  return (
    <div className={styles.page}>
      <PageControlBar
        as="header"
        leading={
          <div className={styles.controlBarLeading}>
            <span className={`status-dot ${overallStatusTone}`} aria-hidden="true" />
            <strong className={styles.controlBarTitle}>{t('manager_updates.title')}</strong>
            {showControlSummary && (
              <span className={`${styles.controlMetaChip} ${styles[overallStatusTone]}`}>
                {controlSummaryLabel}
              </span>
            )}
            {latestCheckedTime && (
              <span className={styles.controlMetaTime}>
                {t('manager_updates.last_checked', { time: latestCheckedTime })}
              </span>
            )}
          </div>
        }
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={checkingAll}
            disabled={checkAllDisabled}
            onClick={() => void handleCheckAll()}
          >
            {!checkingAll && <IconRefreshCw size={15} aria-hidden="true" />}
            {t('manager_updates.check_all_now')}
          </Button>
        }
      />

      <section
        className={styles.productSection}
        aria-labelledby="cpamp-update-title"
        onDragOver={handleCardDragOver}
        onDragLeave={handleCardDragLeave}
        onDrop={handleCardDrop}
      >
        <Card className={`${styles.release} ${cardDragActive ? styles['is-drag-active'] : ''}`}>
          <div className={styles.plaqueRow}>
            <div className={styles.plaqueIdentity}>
              <span className={styles.plaqueIconTile} aria-hidden="true">
                <IconShieldCheck size={20} />
              </span>
              <div className={styles.plaqueMain}>
                <div className={styles.plaqueTitleRow}>
                  <h2 id="cpamp-update-title" ref={titleRef} tabIndex={-1}>
                    {t('manager_updates.product')}
                  </h2>
                  <span
                    className={`${styles.plaqueVersion} ${
                      showCPAMPTransition ? styles['is-transition'] : ''
                    }`}
                  >
                    {runningReleaseUrl ? (
                      <a
                        className={styles.versionExternalLink}
                        href={runningReleaseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {displayRunningVersion}
                        <IconExternalLink size={12} aria-hidden="true" />
                      </a>
                    ) : (
                      displayRunningVersion
                    )}
                    {showCPAMPTransition && <span>{`→ ${cpampTransitionTarget}`}</span>}
                  </span>
                  <span className={`status-pill ${cardStatusTone} ${styles.plaqueStatus}`}>
                    <span className={`status-dot ${cardStatusTone}`} aria-hidden="true" />
                    {cardStatusLabel}
                  </span>
                </div>
                <p className={styles.plaqueSubtitle}>{cpampSubtitle}</p>
              </div>
            </div>
            <div className={styles.plaqueActions}>
              {showRollbackControl && activeSelfUpdate && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={!hasConnection || mutationLocked}
                  onClick={() => {
                    if (!mutationLocked) {
                      setConfirmation({
                        kind: 'rollback',
                        scope: connectionScope,
                        activeSlot: activeSelfUpdate.active_slot,
                        targetVersion: activeSelfUpdate.rollback_target_version,
                      });
                    }
                  }}
                >
                  <IconRotateCcw size={14} aria-hidden="true" />
                  {t('manager_updates.slot_rollback_cta', {
                    version: activeSelfUpdate.rollback_target_version,
                  })}
                </Button>
              )}
              {showSchemaBlockedControl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => openDrawer('release')}
                >
                  {t('manager_updates.footer_status_view_recovery')}
                </Button>
              )}
              {canShowOfflineAction && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => openDrawer('offline')}
                >
                  <IconArrowUpFromLine size={15} aria-hidden="true" />
                  {t('manager_updates.open_offline_install')}
                  {newerStagedCount > 0 && (
                    <span className={styles.controlBadgeCount}>{newerStagedCount}</span>
                  )}
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!available}
                onClick={() => openDrawer('settings')}
              >
                <IconSettings size={15} aria-hidden="true" />
                {t('manager_updates.open_settings')}
              </Button>
            </div>
          </div>

          {hasCPAMPInset && (
            <div className={styles.plaqueInset}>
              {recoveryRequired && (
                <div className={`${styles.priorityBanner} ${styles['is-danger']}`} role="alert">
                  <div className={styles.priorityBannerHead}>
                    <IconTriangleAlert size={16} aria-hidden="true" />
                    <strong>{t('manager_updates.slot_recovery_required_title')}</strong>
                  </div>
                  <p className={styles.priorityBannerBody}>
                    {recoveryFailureCode
                      ? t('manager_updates.slot_recovery_required_body', {
                          code: recoveryFailureCode,
                        })
                      : t('manager_updates.slot_recovery_required_body_no_code')}
                  </p>
                  <div className={styles.recoveryInlineActions}>
                    <code className={styles.recoveryInlineCmd}>{RECOVERY_RESTORE_COMMAND}</code>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => void handleCopyRecoveryInline()}
                    >
                      {recoveryCopyState === 'copied' ? (
                        <IconCheck size={13} aria-hidden="true" />
                      ) : (
                        <IconCopy size={13} aria-hidden="true" />
                      )}
                      {t(
                        recoveryCopyState === 'copied'
                          ? 'manager_updates.copied'
                          : 'manager_updates.copy_command'
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => openDrawer('release')}
                    >
                      {t('manager_updates.open_release_drawer')}
                    </Button>
                  </div>
                </div>
              )}

              {showTrialRollbackBanner && activeSelfUpdate?.last_rolled_back_slot && (
                <div className={`${styles.priorityBanner} ${styles['is-warning']}`} role="alert">
                  <div className={styles.priorityBannerRow}>
                    <div className={styles.priorityBannerHead}>
                      <IconTriangleAlert size={16} aria-hidden="true" />
                      <strong>{t('manager_updates.trial_rollback_title')}</strong>
                    </div>
                    <div className={styles.priorityBannerActions}>
                      {stagedSlots.includes(activeSelfUpdate.last_rolled_back_slot) && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          onClick={() => openDrawer('offline')}
                        >
                          {t('manager_updates.trial_rollback_manage_staged')}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setDismissedTrialRollbackKey(trialRollbackKey)}
                      >
                        {t('cpa_updates.dismiss')}
                      </Button>
                    </div>
                  </div>
                  <p className={styles.priorityBannerBody}>
                    {activeSelfUpdate.last_failure_code
                      ? t('manager_updates.trial_rollback_body', {
                          version: activeSelfUpdate.last_rolled_back_slot,
                          code: activeSelfUpdate.last_failure_code,
                        })
                      : t('manager_updates.trial_rollback_body_no_code', {
                          version: activeSelfUpdate.last_rolled_back_slot,
                        })}
                  </p>
                </div>
              )}

              {slotCompleted && (
                <div className={styles.completedBanner} role="status" aria-live="polite">
                  <div className={styles.completedText}>
                    <IconCheck size={16} aria-hidden="true" />
                    <p>
                      {t(
                        slotCompleted.action === 'rollback'
                          ? 'manager_updates.slot_rollback_succeeded'
                          : 'manager_updates.slot_upgrade_succeeded',
                        { version: slotCompleted.version }
                      )}
                    </p>
                  </div>
                  <div className={styles.completedActions}>
                    {panelNeedsReload && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => window.location.reload()}
                      >
                        <IconRefreshCw size={13} aria-hidden="true" />
                        {t('manager_updates.reload_panel_cta')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => setSlotCompletedState(null)}
                    >
                      {t('cpa_updates.dismiss')}
                    </Button>
                  </div>
                </div>
              )}

              {ambiguousSwitch && (
                <div className={`${styles.priorityBanner} ${styles['is-warning']}`} role="alert">
                  <div className={styles.priorityBannerRow}>
                    <div className={styles.priorityBannerHead}>
                      <IconTriangleAlert size={16} aria-hidden="true" />
                      <strong>{t('manager_updates.slot_switch_ambiguous_title')}</strong>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      loading={ambiguousRefreshing}
                      disabled={ambiguousRefreshing || !hasConnection}
                      onClick={() => void handleRecheckAmbiguousSwitch()}
                    >
                      <IconRefreshCw size={13} aria-hidden="true" />
                      {t('common.refresh')}
                    </Button>
                  </div>
                  <p className={styles.priorityBannerBody}>
                    {reconnectTimedOut
                      ? t('manager_updates.slot_reconnecting_timeout')
                      : t('manager_updates.slot_switch_ambiguous_body')}
                  </p>
                </div>
              )}

              {slotErrorGuidance && (
                <div className={`${styles.priorityBanner} ${styles['is-danger']}`} role="alert">
                  <div className={styles.priorityBannerRow}>
                    <div className={styles.priorityBannerHead}>
                      <IconTriangleAlert size={16} aria-hidden="true" />
                      <span>{slotErrorGuidance.text}</span>
                    </div>
                    {slotErrorGuidance.suggestManualUpgrade && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => openDrawer('release')}
                      >
                        {t('manager_updates.slot_error_open_manual_upgrade')}
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {reconnectTimedOut && !ambiguousSwitch && (
                <div className={`${styles.priorityBanner} ${styles['is-warning']}`} role="alert">
                  <p className={styles.priorityBannerBody}>
                    {t('manager_updates.slot_reconnecting_timeout')}
                  </p>
                </div>
              )}

              {cpampLiveProgressActive && (
                <div className={styles.liveProgressStrip} role="status" aria-live="polite">
                  <div className={styles.liveProgressHeader}>
                    <span className={styles.liveProgressLabel}>{cpampLiveLabel}</span>
                    {cpampLiveStat && (
                      <span className={styles.liveProgressStat}>{cpampLiveStat}</span>
                    )}
                  </div>
                  <div
                    className={styles.progressTrack}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={cpampProgressPct ?? undefined}
                  >
                    <div
                      className={`${styles.progressFill} ${
                        cpampProgressPct === null ? styles['is-indeterminate'] : ''
                      }`}
                      style={
                        cpampProgressPct !== null ? { width: `${cpampProgressPct}%` } : undefined
                      }
                    />
                  </div>
                  <p className={styles.liveProgressFootnote}>
                    {t(
                      uploadProgress
                        ? 'manager_updates.live_progress_upload_hint'
                        : inTrialPhase
                          ? 'manager_updates.slot_reconnecting_trial_hint'
                          : 'manager_updates.live_progress_leave_hint'
                    )}
                  </p>
                </div>
              )}

              {showStagedCallout && (
                <div className={styles.updateCallout}>
                  <div className={styles.calloutRow}>
                    <div className={styles.calloutInfo}>
                      <div className={styles.calloutHeadline}>
                        <strong>
                          {t('manager_updates.callout_staged_title', {
                            version: readyToActivateVersion,
                          })}
                        </strong>
                      </div>
                      <p className={styles.calloutDesc}>
                        {t('manager_updates.slot_staged_hint', {
                          version: readyToActivateVersion,
                        })}
                      </p>
                      {info && info.release.version === readyToActivateVersion && (
                        <div>
                          <button
                            type="button"
                            className={styles.inlineTextButton}
                            onClick={() => openDrawer('release')}
                          >
                            {t('manager_updates.open_release_drawer')}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className={styles.calloutActions}>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={!hasConnection || mutationLocked}
                        loading={slotBusy && !uploadProgress}
                        onClick={() => {
                          if (!mutationLocked) {
                            setConfirmation({
                              kind: 'activate',
                              scope: connectionScope,
                              version: readyToActivateVersion,
                            });
                          }
                        }}
                      >
                        {t('manager_updates.slot_activate_cta', {
                          version: readyToActivateVersion,
                        })}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {showAvailableCallout && info && (
                <div className={styles.updateCallout}>
                  {(failed || stale) && (
                    <p className={styles.warning} role="status">
                      {t(failed ? 'manager_updates.failed' : 'manager_updates.stale')} ·{' '}
                      {t('manager_updates.cached_release')}
                    </p>
                  )}
                  <div className={styles.calloutRow}>
                    <div className={styles.calloutInfo}>
                      <div className={styles.calloutHeadline}>
                        <strong>
                          {t('manager_updates.callout_available_title', {
                            version: info.release.version,
                          })}
                        </strong>
                        {stageLabel && <span className={styles.stage}>{stageLabel}</span>}
                        {matchedSlotAssetSize > 0 && (
                          <span className={styles.calloutMeta}>
                            {formatMB(matchedSlotAssetSize)}
                          </span>
                        )}
                      </div>
                      {infoSummary && <p className={styles.calloutDesc}>{infoSummary}</p>}
                      {info.compatibility.minimum_cpa_version && !blockedByMigration && (
                        <p className={styles.calloutDesc} role="note">
                          {t('manager_updates.minimum_cpa', {
                            version: info.compatibility.minimum_cpa_version,
                          })}
                        </p>
                      )}
                      {(directSlotUpgradeReady || blockedByMigration) && (
                        <div>
                          <button
                            type="button"
                            className={styles.inlineTextButton}
                            onClick={() => openDrawer('release')}
                          >
                            {t('manager_updates.open_release_drawer')}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className={styles.calloutActions}>
                      {directSlotUpgradeReady ? (
                        <>
                          <SegmentedTabs
                            idBase="manager-slot-source"
                            variant="joined"
                            responsiveFullWidth={false}
                            items={[
                              { id: 'github', label: t('manager_updates.slot_source_github') },
                              { id: 'cdn', label: t('manager_updates.slot_source_cdn') },
                              { id: 'upload', label: t('manager_updates.slot_source_upload') },
                            ]}
                            activeTab={sourceMode}
                            onChange={(nextMode) => {
                              setSourceMode(nextMode);
                              setSlotError(null);
                            }}
                            ariaLabel={t('manager_updates.slot_source_label')}
                          />
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            disabled={
                              !hasConnection ||
                              mutationLocked ||
                              (sourceMode === 'cdn' && !cdnPrefixValid) ||
                              (sourceMode === 'upload' &&
                                (!inlineUploadFile || Boolean(inlineUploadErrorKey)))
                            }
                            loading={slotBusy}
                            onClick={() => {
                              if (!mutationLocked) {
                                setConfirmation({
                                  kind: 'update_now',
                                  scope: connectionScope,
                                  version: targetVersion,
                                  origin: 'inline',
                                  sourceMode,
                                  cdnPrefix: trimmedPrefix,
                                  uploadFile: inlineUploadFile,
                                });
                              }
                            }}
                          >
                            {sourceMode === 'upload'
                              ? t('manager_updates.update_now_upload_cta')
                              : t('manager_updates.update_now_cta')}
                          </Button>
                        </>
                      ) : !blockedByMigration ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => openDrawer('release')}
                        >
                          <IconFileText size={14} aria-hidden="true" />
                          {t('manager_updates.open_release_drawer')}
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {directSlotUpgradeReady && sourceMode === 'cdn' && (
                    <div className={styles.calloutSourceFields}>
                      <div className={styles.presetChips}>
                        {cdnPresets.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className={`${styles.presetChip} ${
                              trimmedPrefix === preset ? styles['is-selected'] : ''
                            }`}
                            onClick={() => setCdnPrefix(preset)}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <label className={styles.sourceFieldLabel} htmlFor="manager-slot-cdn-prefix">
                        {t('manager_updates.slot_cdn_prefix_label')}
                      </label>
                      <input
                        id="manager-slot-cdn-prefix"
                        type="url"
                        className={styles.sourceInput}
                        value={cdnPrefix}
                        placeholder={t('manager_updates.slot_cdn_prefix_placeholder')}
                        aria-invalid={trimmedPrefix !== '' && !cdnPrefixValid}
                        onChange={(event) => setCdnPrefix(event.target.value)}
                      />
                      {trimmedPrefix !== '' && !cdnPrefixValid && (
                        <p className={styles.sourceError} role="alert">
                          {t('manager_updates.slot_cdn_prefix_invalid')}
                        </p>
                      )}
                      <p className={styles.sourceHint}>{t('manager_updates.slot_cdn_prefix_hint')}</p>
                    </div>
                  )}

                  {directSlotUpgradeReady && sourceMode === 'upload' && (
                    <div className={styles.calloutSourceFields}>
                      <div className={styles.uploadRow}>
                        <input
                          id="manager-slot-upload-file"
                          type="file"
                          accept=".tar.gz,application/gzip,application/x-gzip"
                          className={styles.uploadFileInput}
                          disabled={mutationLocked}
                          onChange={handleInlineFileChange}
                        />
                        <label
                          htmlFor="manager-slot-upload-file"
                          className={styles.uploadFileLabel}
                        >
                          <IconArrowUpFromLine size={14} aria-hidden="true" />
                          {t('manager_updates.slot_upload_choose_file')}
                        </label>
                        {inlineUploadFile && (
                          <span className={styles.uploadFileName}>
                            {inlineUploadFile.name} ({formatMB(inlineUploadFile.size)})
                          </span>
                        )}
                      </div>
                      {inlineUploadErrorKey && (
                        <p className={styles.sourceError} role="alert">
                          {t(inlineUploadErrorKey)}
                        </p>
                      )}
                      <p className={styles.sourceHint}>
                        {t('manager_updates.slot_upload_file_hint')}
                      </p>
                    </div>
                  )}

                  {blockedByMigration ? (
                    <div className={styles.manualFallbackNotice} role="note">
                      <div className={styles.manualFallbackText}>
                        <p>{t('manager_updates.migration')}</p>
                        {info.compatibility.minimum_cpa_version && (
                          <p>
                            {t('manager_updates.minimum_cpa', {
                              version: info.compatibility.minimum_cpa_version,
                            })}
                          </p>
                        )}
                      </div>
                      {upgradeAllowed && isSafeGuideUrl(info.update.upgrade_guide_url) && (
                        <a
                          className="btn btn-secondary btn-sm"
                          href={info.update.upgrade_guide_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {t('manager_updates.migration_guide')}
                          <IconExternalLink size={14} aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  ) : directSlotUpgradeReady ? (
                    <p className={styles.calloutFootnote}>
                      {t('manager_updates.callout_one_click_reassurance', {
                        version: displayRunningVersion,
                      })}
                    </p>
                  ) : null}
                </div>
              )}

              {showClassifiedError && (
                <div className={styles.classifiedErrorBlock} role="alert">
                  <div className={styles.classifiedErrorHead}>
                    <IconTriangleAlert size={16} aria-hidden="true" />
                    <strong>
                      {checkErrorKind === 'release_not_found'
                        ? t('manager_updates.check_failed_release_not_found_title')
                        : t(
                            checkedTime
                              ? 'manager_updates.failed'
                              : 'manager_updates.check_failed_no_cache'
                          )}
                    </strong>
                  </div>
                  <p className={styles.classifiedErrorHint}>
                    {checkErrorKind === 'release_not_found'
                      ? t('manager_updates.check_failed_release_not_found_hint')
                      : checkErrorKind === 'persistence_failed'
                        ? t('manager_updates.check_failed_persistence_hint')
                        : checkErrorKind === 'network_error'
                          ? t('manager_updates.check_failed_network_hint')
                          : checkErrorKind === 'upstream_error'
                            ? t('manager_updates.check_failed_upstream_hint')
                            : checkErrorKind === 'invalid_metadata'
                              ? t('manager_updates.check_failed_metadata_hint')
                              : t('manager_updates.check_failed_hint')}
                  </p>
                  {status?.last_error && (!checkErrorKind || checkErrorKind === 'unknown') && (
                    <code className={styles.errorDetail}>{status.last_error}</code>
                  )}
                </div>
              )}

              {showStandaloneStaleNote && (
                <p className={styles.warning} role="status">
                  {t('manager_updates.stale')}
                </p>
              )}
            </div>
          )}
        </Card>
      </section>

      <CPAUpdateCard
        key={cpa.scope}
        flow={cpa}
        disabledByRecovery={cpaMutationLocked}
        hideHeaderCheck
      />
      <ManagerUpdateDrawer
        open={drawerOpen}
        activeTab={drawerTab}
        onTabChange={setDrawerTab}
        onClose={() => setDrawerOpen(false)}
        available={available}
        busy={busy}
        status={status}
        statusTone={drawerStatusTone}
        currentVersion={currentVersion}
        runningVersion={effectiveRunningVersion}
        baseImageVersion={baseImageVersion}
        runningSlot={runningSlot}
        panelVersion={panelVersion}
        channel={channel}
        channelOptions={channelOptions}
        onChangeChannel={handleChangeChannel}
        info={info}
        upgradeAllowed={upgradeAllowed}
        activeSelfUpdate={activeSelfUpdate}
        selfUpdateSupported={selfUpdateSupported}
        recoveryRequired={recoveryRequired}
        hasConnection={hasConnection}
        slotBusy={slotBusy}
        inTrialOrReconnect={inFocusedTrialOrReconnect}
        ambiguousLocked={ambiguousLocked}
        offlineFile={offlineFile}
        offlineUploadErrorKey={offlineUploadErrorKey}
        offlineVersion={offlineVersion}
        offlineVersionValid={offlineVersionValid}
        offlineVersionAutoDetected={offlineVersionAutoDetected}
        onSelectOfflineFile={handleSelectOfflineFile}
        onClearOfflineFile={handleClearOfflineFile}
        onChangeOfflineVersion={handleChangeOfflineVersion}
        onOfflineUpload={handleOfflineUpload}
        activeOfflineUploadMode={activeOfflineUploadMode}
        slotProgressUI={slotProgressUI}
        slotErrorGuidance={slotErrorGuidance}
        stagedSlots={stagedSlotItems}
        onActivateStaged={(version) => {
          if (mutationLocked) return;
          setDrawerOpen(false);
          setConfirmation({ kind: 'activate', scope: connectionScope, version });
        }}
        onDeleteStaged={handleDeleteStaged}
        onCheckNow={handleCheckAll}
        checking={checkingAll}
        checkDisabled={checkAllDisabled}
      />

      <Modal
        open={!!activeConfirmation}
        className={styles.cpaConfirmation}
        onClose={() => setConfirmation(null)}
        title={t(
          activeConfirmation?.kind === 'rollback'
            ? 'manager_updates.slot_rollback_confirm_title'
            : activeConfirmation?.kind === 'update_now'
              ? 'manager_updates.update_now_title'
              : 'manager_updates.slot_activate_title',
          { version: confirmationVersion }
        )}
        footer={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmation(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant={activeConfirmation?.kind === 'rollback' ? 'danger' : 'primary'}
              size="sm"
              disabled={!confirmationAllowed}
              onClick={() => void handleConfirmAction()}
            >
              {t(
                activeConfirmation?.kind === 'rollback'
                  ? 'manager_updates.slot_rollback_confirm_btn'
                  : activeConfirmation?.kind === 'update_now'
                    ? 'manager_updates.update_now_confirm'
                    : 'manager_updates.slot_activate_confirm'
              )}
            </Button>
          </>
        }
      >
        <p className={styles.confirmationText}>
          {t(
            activeConfirmation?.kind === 'rollback'
              ? 'manager_updates.slot_rollback_confirm_warning'
              : activeConfirmation?.kind === 'update_now'
                ? 'manager_updates.update_now_warning'
                : 'manager_updates.slot_activate_warning',
            { version: confirmationVersion }
          )}
        </p>
        <ul className={styles.confirmationChecklist}>
          {activeConfirmation?.kind === 'rollback' ? (
            <>
              <li>
                {t('manager_updates.modal_rollback_impact_1', {
                  version: confirmationVersion,
                })}
              </li>
              <li>
                {t('manager_updates.modal_rollback_impact_2', {
                  version: confirmationVersion,
                })}
              </li>
              <li>
                {t('manager_updates.modal_rollback_impact_3', {
                  version: confirmationVersion,
                })}
              </li>
            </>
          ) : (
            <>
              <li>
                {t('manager_updates.modal_activate_impact_1', {
                  version: confirmationVersion,
                })}
              </li>
              <li>
                {t('manager_updates.modal_activate_impact_2', {
                  version: confirmationVersion,
                })}
              </li>
              <li>
                {t('manager_updates.modal_activate_impact_3', {
                  version: confirmationVersion,
                })}
              </li>
            </>
          )}
        </ul>
      </Modal>
    </div>
  );
}
