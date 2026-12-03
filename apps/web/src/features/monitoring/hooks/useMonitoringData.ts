import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MonitoringAnalyticsEventRow } from '@/services/api/usageService';
import type { AuthFileItem } from '@/types/authFile';
import type { CredentialInfo } from '@/types/sourceInfo';
import { buildSourceInfoMap } from '@/utils/sourceResolver';
import { collectUsageDetailsWithEndpoint, normalizeAuthIndex } from '@/utils/usage';
import { readString } from '../model/base';
import { buildApiKeyDisplayMap } from '../model/apiKeys';
import { buildMonitoringAuthMetaMap } from '../model/authMeta';
import { getRangeBounds, isRollingHourRange, shouldUseHourlyTimeline } from '../model/range';
import {
  buildChannelRows,
  buildFailureRows,
  buildFailureSourceRows,
  buildHourlyDistribution,
  buildModelRows,
  buildModelShareRows,
  buildStatusChips,
  buildTaskBuckets,
  buildTimeline,
} from '../model/chartBuilders';
import {
  buildAnalyticsFilters,
  buildAccountRowsFromAnalytics,
  buildApiKeyRowsFromAnalytics,
  buildChannelRowsFromAnalytics,
  buildFailureRowsFromAnalytics,
  buildFailureSourceRowsFromAnalytics,
  buildFilterOptionsFromAnalytics,
  buildHourlyDistributionFromAnalytics,
  buildModelRowsFromAnalytics,
  buildModelShareRowsFromAnalytics,
  buildSummaryFromAnalytics,
  buildTaskBucketsFromAnalytics,
  buildTimelineFromAnalytics,
  buildUsageDetailsFromAnalyticsEvents,
  mergeAnalyticsEventItems,
} from '../model/analyticsAdapters';
import { buildEventRows } from '../model/eventRows';
import {
  buildMonitoringCenterAnalyticsInclude,
  buildMonitoringFilterSelectorsScopeKey,
  buildMonitoringFilterSelectorsInclude,
  mergeMonitoringAccountOptionRows,
} from '../model/monitoringAnalyticsModel';
import {
  buildAccountRows,
  buildApiKeyRows,
  buildMonitoringSummary,
  buildRangeFilteredRows,
  buildScopeFilteredRows,
  shouldIncludeInStats,
} from '../model/rowBuilders';
import type {
  MonitoringAuthMeta,
  MonitoringApiKeyRow,
  MonitoringChannelMeta,
  MonitoringFilterOptions,
  MonitoringMetadata,
  UseMonitoringDataParams,
  UseMonitoringDataReturn,
} from '../model/types';
import type { MonitoringMetaPayload } from '../model/types';
import { loadMonitoringMetaPayload } from '../services/monitoringMetaService';
import { useMonitoringAnalytics } from './useMonitoringAnalytics';

export type {
  MonitoringAccountModelSpendRow,
  MonitoringAccountRow,
  MonitoringApiKeyModelSpendRow,
  MonitoringApiKeyRow,
  MonitoringChannelMeta,
  MonitoringChannelRow,
  MonitoringCustomTimeRange,
  MonitoringEventRow,
  MonitoringFailureRow,
  MonitoringFailureSourceRow,
  MonitoringKpi,
  MonitoringMetadata,
  MonitoringModelRow,
  MonitoringModelShareRow,
  MonitoringRealtimeRow,
  MonitoringScopeFilters,
  MonitoringStatusChip,
  MonitoringStatusTone,
  MonitoringSummary,
  MonitoringTaskBucketRow,
  MonitoringTimeRange,
  MonitoringTimelinePoint,
  UseMonitoringDataParams,
  UseMonitoringDataReturn,
} from '../model/types';
export { buildApiKeyDisplayMap } from '../model/apiKeys';
export { buildMonitoringAuthMetaMap } from '../model/authMeta';
export { getRangeBounds } from '../model/range';
export {
  buildAccountRows,
  buildApiKeyRows,
  buildMonitoringSummary,
  buildRangeFilteredRows,
  buildScopeFilteredRows,
  buildRealtimeMonitorRows,
} from '../model/rowBuilders';

const MONITORING_EVENTS_PAGE_LIMIT = 500;
export const MONITORING_EVENTS_RETENTION_LIMIT = 2_000;
const MONITORING_PRESENTATION_CACHE_LIMIT = 4;
const EMPTY_MONITORING_ANALYTICS_EVENT_ROWS: MonitoringAnalyticsEventRow[] = [];

interface MonitoringEventsPageState {
  scopeKey: string;
  beforeMs: number | null;
  beforeId: number | null;
  items: MonitoringAnalyticsEventRow[];
  loadingMore: boolean;
  lastPageKey: string;
}

export type MonitoringPresentationSnapshot = Pick<
  UseMonitoringDataReturn,
  | 'summary'
  | 'coverage'
  | 'timeline'
  | 'timelineGranularity'
  | 'hourlyDistribution'
  | 'modelShareRows'
  | 'channelRows'
  | 'modelRows'
  | 'failureSourceRows'
  | 'taskBuckets'
  | 'recentFailures'
  | 'accountRows'
  | 'apiKeyRows'
  | 'filterOptions'
  | 'filteredRows'
  | 'eventsHasMore'
  | 'eventsLoadingMore'
  | 'eventsRetentionLimited'
  | 'eventsTotalCount'
  | 'eventsLoadedCount'
  | 'lastRefreshedAt'
  | 'rollingRangeBounds'
>;

export interface MonitoringPresentationSnapshotResolution {
  snapshot: MonitoringPresentationSnapshot;
  hasPresentationSnapshot: boolean;
  usingSnapshotFallback: boolean;
}

interface MonitoringPresentationSnapshotStore {
  cachedSnapshots: Map<string, MonitoringPresentationSnapshot>;
  lastStableSnapshot: MonitoringPresentationSnapshot | null;
}

const createEventsPageState = (scopeKey = ''): MonitoringEventsPageState => ({
  scopeKey,
  beforeMs: null,
  beforeId: null,
  items: [],
  loadingMore: false,
  lastPageKey: '',
});

const buildEventsPageKey = (
  scopeKey: string,
  beforeMs: number | null,
  pageItems: MonitoringAnalyticsEventRow[],
  nextBeforeMs: number
) =>
  [
    scopeKey,
    beforeMs ?? 'root',
    nextBeforeMs,
    pageItems.length,
    pageItems[0]?.event_hash ?? '',
    pageItems[pageItems.length - 1]?.event_hash ?? '',
  ].join(':');

export const buildMonitoringEventsScopeKey = (
  timeRange: UseMonitoringDataParams['timeRange'],
  analyticsBounds: { startMs: number; endMs: number } | null,
  searchQuery: string,
  searchApiKeyHash: string | undefined,
  filters: unknown,
  granularity: string,
  connectionScopeKey?: string | null,
  activeDataTab?: UseMonitoringDataParams['activeDataTab']
) =>
  JSON.stringify({
    range: timeRange,
    // A rolling preset stays selected when its request window advances.
    bounds: isRollingHourRange(timeRange)
      ? null
      : timeRange === 'custom'
        ? analyticsBounds
        : analyticsBounds && { startMs: analyticsBounds.startMs },
    connectionScopeKey,
    activeDataTab: isRollingHourRange(timeRange) ? activeDataTab : undefined,
    searchQuery,
    searchApiKeyHash,
    filters,
    granularity,
  });

export const mergeMonitoringEventsPageItems = (
  previousItems: MonitoringAnalyticsEventRow[],
  pageItems: MonitoringAnalyticsEventRow[],
  requestBeforeMs: number | null
) => {
  if (requestBeforeMs) {
    return mergeAnalyticsEventItems(previousItems, pageItems).slice(
      0,
      MONITORING_EVENTS_RETENTION_LIMIT
    );
  }
  if (previousItems.length === 0) {
    return pageItems.slice(0, MONITORING_EVENTS_RETENTION_LIMIT);
  }
  return mergeAnalyticsEventItems(pageItems, previousItems).slice(
    0,
    MONITORING_EVENTS_RETENTION_LIMIT
  );
};

export const resetMonitoringEventsPageCursor = (
  state: MonitoringEventsPageState
): MonitoringEventsPageState => {
  if (state.beforeMs === null && state.beforeId === null && !state.loadingMore) {
    return state;
  }
  return {
    ...state,
    beforeMs: null,
    beforeId: null,
    loadingMore: false,
  };
};

export const withoutMonitoringSnapshotEvents = (
  snapshot: MonitoringPresentationSnapshot
): MonitoringPresentationSnapshot => ({
  ...snapshot,
  filteredRows: [],
  eventsHasMore: false,
  eventsLoadingMore: false,
  eventsRetentionLimited: false,
  eventsTotalCount: 0,
  eventsLoadedCount: 0,
});

const uniqueOptionValues = (values: Array<string | null | undefined>) =>
  Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean))).sort(
    (left, right) => left.localeCompare(right)
  );

const mergeMonitoringApiKeyOptionRows = (
  ...collections: ReadonlyArray<readonly MonitoringApiKeyRow[]>
) => {
  const rows = new Map<string, MonitoringApiKeyRow>();
  collections.flat().forEach((row) => {
    const key = row.apiKeyHash.trim().toLowerCase() || row.id;
    if (!rows.has(key)) {
      rows.set(key, row);
    }
  });
  return Array.from(rows.values());
};

export const resolveMonitoringDisplayEventItems = ({
  analyticsData,
  currentPageItems,
  eventsPageItems,
  eventsBeforeMs,
  dataStale,
}: {
  analyticsData: { events?: { items: MonitoringAnalyticsEventRow[] } } | null;
  currentPageItems: MonitoringAnalyticsEventRow[] | null;
  eventsPageItems: MonitoringAnalyticsEventRow[];
  eventsBeforeMs: number | null;
  dataStale: boolean;
}): MonitoringAnalyticsEventRow[] => {
  if (dataStale) {
    return eventsPageItems.length > 0
      ? eventsPageItems
      : (analyticsData?.events?.items ?? EMPTY_MONITORING_ANALYTICS_EVENT_ROWS);
  }

  if (!currentPageItems) {
    return eventsPageItems;
  }

  const existingEventHashes = new Set(eventsPageItems.map((item) => item.event_hash));
  if (currentPageItems.every((item) => existingEventHashes.has(item.event_hash))) {
    return eventsPageItems;
  }

  return mergeMonitoringEventsPageItems(eventsPageItems, currentPageItems, eventsBeforeMs);
};

export const resolveMonitoringPresentationSnapshot = ({
  computedSnapshot,
  scopeKey,
  dataStale,
  cachedSnapshots,
  lastStableSnapshot,
}: {
  computedSnapshot: MonitoringPresentationSnapshot;
  scopeKey: string;
  dataStale: boolean;
  cachedSnapshots: ReadonlyMap<string, MonitoringPresentationSnapshot>;
  lastStableSnapshot: MonitoringPresentationSnapshot | null;
}): MonitoringPresentationSnapshotResolution => {
  if (!dataStale) {
    return {
      snapshot: computedSnapshot,
      hasPresentationSnapshot: true,
      usingSnapshotFallback: false,
    };
  }

  const snapshot = cachedSnapshots.get(scopeKey) ?? lastStableSnapshot;
  return {
    snapshot: snapshot ?? computedSnapshot,
    hasPresentationSnapshot: Boolean(snapshot),
    usingSnapshotFallback: Boolean(snapshot),
  };
};

export function useMonitoringData({
  usage,
  config,
  connectionScopeKey,
  modelPrices,
  apiKeyAliases,
  timeRange,
  customTimeRange,
  searchQuery,
  searchApiKeyHash,
  scopeFilters,
  activeDataTab = 'accounts',
}: UseMonitoringDataParams): UseMonitoringDataReturn {
  const connectionScopeKeyRef = useRef<string | null>(connectionScopeKey ?? null);
  const authFilesLoadedRef = useRef(false);
  const channelsLoadedRef = useRef(false);
  useLayoutEffect(() => {
    connectionScopeKeyRef.current = connectionScopeKey ?? null;
    authFilesLoadedRef.current = false;
    channelsLoadedRef.current = false;
  }, [connectionScopeKey]);
  const [authFiles, setAuthFiles] = useState<AuthFileItem[]>([]);
  const [authFilesLoaded, setAuthFilesLoaded] = useState(false);
  const [channels, setChannels] = useState<MonitoringChannelMeta[]>([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [analyticsNowMs, setAnalyticsNowMs] = useState(() => Date.now());
  const [eventsPageState, setEventsPageState] = useState<MonitoringEventsPageState>(() =>
    createEventsPageState()
  );
  const advanceRangeClock = useCallback(() => {
    setEventsPageState(resetMonitoringEventsPageCursor);
    setAnalyticsNowMs(Date.now());
  }, []);
  const rollingRange = isRollingHourRange(timeRange);
  const [presentationSnapshotStore, setPresentationSnapshotStore] =
    useState<MonitoringPresentationSnapshotStore>(() => ({
      cachedSnapshots: new Map(),
      lastStableSnapshot: null,
    }));
  const metaRequestGenerationRef = useRef(0);

  const analyticsBounds = useMemo(() => {
    const bounds = getRangeBounds(timeRange, analyticsNowMs, customTimeRange);
    if (!bounds) return null;
    return {
      startMs: Number.isFinite(bounds.startMs) && bounds.startMs > 0 ? bounds.startMs : 1,
      endMs: Math.max(bounds.endMs, 1),
    };
  }, [analyticsNowMs, customTimeRange, timeRange]);

  const refreshMeta = useCallback(
    async (showLoading: boolean = true): Promise<MonitoringMetaPayload | null> => {
      const requestScopeKey = connectionScopeKey ?? null;
      if (connectionScopeKeyRef.current !== requestScopeKey) return null;
      const requestGeneration = ++metaRequestGenerationRef.current;

      if (showLoading) {
        setLoading(true);
        setError('');
      }

      const payload = await loadMonitoringMetaPayload(config);
      if (
        connectionScopeKeyRef.current !== requestScopeKey ||
        metaRequestGenerationRef.current !== requestGeneration
      ) {
        return null;
      }

      const replaceAuthFiles = payload.authFilesLoaded || !authFilesLoadedRef.current;
      const replaceChannels = payload.channelsLoaded || !channelsLoadedRef.current;
      if (replaceAuthFiles) setAuthFiles(payload.authFiles);
      if (replaceChannels) setChannels(payload.channels);
      if (payload.authFilesLoaded) authFilesLoadedRef.current = true;
      if (payload.channelsLoaded) channelsLoadedRef.current = true;
      setAuthFilesLoaded(authFilesLoadedRef.current);
      setChannelsLoaded(channelsLoadedRef.current);
      setError(payload.error);
      setLoading(false);
      advanceRangeClock();
      return payload;
    },
    [advanceRangeClock, config, connectionScopeKey]
  );

  useEffect(() => {
    let cancelled = false;
    const requestScopeKey = connectionScopeKey ?? null;
    const requestGeneration = ++metaRequestGenerationRef.current;

    loadMonitoringMetaPayload(config).then((payload) => {
      if (
        cancelled ||
        connectionScopeKeyRef.current !== requestScopeKey ||
        metaRequestGenerationRef.current !== requestGeneration
      ) {
        return;
      }
      setAuthFiles(payload.authFiles);
      authFilesLoadedRef.current = payload.authFilesLoaded;
      setAuthFilesLoaded(payload.authFilesLoaded);
      setChannels(payload.channels);
      channelsLoadedRef.current = payload.channelsLoaded;
      setChannelsLoaded(payload.channelsLoaded);
      setError(payload.error);
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [config, connectionScopeKey]);

  const authMetaMap = useMemo(() => buildMonitoringAuthMetaMap(authFiles), [authFiles]);

  const uniqueAuthMeta = useMemo(() => {
    const map = new Map<string, MonitoringAuthMeta>();
    authMetaMap.forEach((item) => {
      map.set(item.authIndex, item);
    });
    return Array.from(map.values());
  }, [authMetaMap]);

  const authFileMap = useMemo(() => {
    const map = new Map<string, CredentialInfo>();
    authFiles.forEach((entry) => {
      const authIndex = normalizeAuthIndex(entry['auth_index'] ?? entry.authIndex);
      if (!authIndex) return;
      map.set(authIndex, {
        name:
          readString(entry.label) ||
          readString(entry.name) ||
          readString(entry.email) ||
          readString(entry.account) ||
          authIndex,
        type: readString(entry.provider) || readString(entry.type),
      });
    });
    return map;
  }, [authFiles]);

  const sourceInfoMap = useMemo(
    () =>
      buildSourceInfoMap({
        geminiApiKeys: config?.geminiApiKeys || [],
        claudeApiKeys: config?.claudeApiKeys || [],
        codexApiKeys: config?.codexApiKeys || [],
        xaiApiKeys: config?.xaiApiKeys || [],
        metaApiKeys: config?.metaApiKeys || [],
        vertexApiKeys: config?.vertexApiKeys || [],
        openaiCompatibility: config?.openaiCompatibility || [],
      }),
    [config]
  );

  const channelByAuthIndex = useMemo(() => {
    const map = new Map<string, MonitoringChannelMeta>();
    channels.forEach((channel) => {
      channel.authIndices.forEach((authIndex) => {
        map.set(authIndex, channel);
      });
    });
    return map;
  }, [channels]);

  const apiKeyDisplayMap = useMemo(() => {
    return buildApiKeyDisplayMap(config?.apiKeys || [], apiKeyAliases || []);
  }, [apiKeyAliases, config?.apiKeys]);

  const analyticsFilters = useMemo(
    () => buildAnalyticsFilters(scopeFilters, authMetaMap, channels),
    [authMetaMap, channels, scopeFilters]
  );

  const analyticsGranularity = useMemo(
    () => (shouldUseHourlyTimeline(timeRange, customTimeRange) ? 'hour' : 'day'),
    [customTimeRange, timeRange]
  );

  const eventsScopeKey = useMemo(
    () =>
      buildMonitoringEventsScopeKey(
        timeRange,
        analyticsBounds,
        searchQuery,
        searchApiKeyHash,
        analyticsFilters,
        analyticsGranularity,
        connectionScopeKey,
        activeDataTab
      ),
    [
      activeDataTab,
      analyticsBounds,
      analyticsFilters,
      analyticsGranularity,
      connectionScopeKey,
      searchApiKeyHash,
      searchQuery,
      timeRange,
    ]
  );

  let activeEventsPageState = eventsPageState;
  if (eventsPageState.scopeKey !== eventsScopeKey) {
    // Invalidate the cursor before rendering or fetching the new scope.
    activeEventsPageState = createEventsPageState(eventsScopeKey);
    setEventsPageState(activeEventsPageState);
  }
  const eventsBeforeMs = activeEventsPageState.beforeMs;
  const eventsBeforeId = activeEventsPageState.beforeId;
  const eventItems = activeEventsPageState.items;
  const eventsLoadingMore = activeEventsPageState.loadingMore;

  const analyticsInclude = useMemo(
    () =>
      buildMonitoringCenterAnalyticsInclude(activeDataTab, analyticsGranularity, {
        limit: MONITORING_EVENTS_PAGE_LIMIT,
        before_ms: eventsBeforeMs,
        before_id: eventsBeforeId,
      }),
    [activeDataTab, analyticsGranularity, eventsBeforeId, eventsBeforeMs]
  );
  const requestedEventsBeforeMs = analyticsInclude.events_page?.before_ms ?? null;
  const requestedEventsBeforeId = analyticsInclude.events_page?.before_id ?? null;
  const analyticsScopeKey = useMemo(
    () => JSON.stringify({ activeDataTab, eventsScopeKey }),
    [activeDataTab, eventsScopeKey]
  );

  const analytics = useMonitoringAnalytics({
    fromMs: analyticsBounds?.startMs,
    toMs: analyticsBounds?.endMs,
    nowMs: analyticsNowMs,
    dataScopeKey: analyticsScopeKey,
    supersedeOnBoundsChange: rollingRange,
    searchQuery,
    searchApiKeyHash,
    filters: analyticsFilters,
    include: analyticsInclude,
    throttleMs: 1_000,
  });
  const filterSelectorsInclude = useMemo(() => buildMonitoringFilterSelectorsInclude(), []);
  const filterSelectorsScopeKey = useMemo(
    () =>
      buildMonitoringFilterSelectorsScopeKey(
        timeRange,
        analyticsBounds,
        searchQuery,
        searchApiKeyHash,
        connectionScopeKey
      ),
    [analyticsBounds, connectionScopeKey, searchApiKeyHash, searchQuery, timeRange]
  );
  const filterSelectorsAnalytics = useMonitoringAnalytics({
    fromMs: analyticsBounds?.startMs,
    toMs: analyticsBounds?.endMs,
    nowMs: analyticsNowMs,
    dataScopeKey: filterSelectorsScopeKey,
    supersedeOnBoundsChange: rollingRange,
    searchQuery,
    searchApiKeyHash,
    include: filterSelectorsInclude,
    throttleMs: 1_000,
  });
  const analyticsData = analytics.data;
  const currentAnalyticsData = analytics.dataStale ? null : analyticsData;
  const currentFilterSelectorsData = filterSelectorsAnalytics.dataStale
    ? null
    : filterSelectorsAnalytics.data;
  const currentPage = currentAnalyticsData?.events;
  // Revalidation can retain the previous response, but only a response for the
  // current window and cursor can replace or extend the rolling event list.
  const acceptedPage = rollingRange && !analytics.dataMatchesRequest ? undefined : currentPage;
  const displayEventItems = useMemo(() => {
    if (rollingRange) {
      if (!currentPage || !analyticsBounds) return EMPTY_MONITORING_ANALYTICS_EVENT_ROWS;
      const items =
        acceptedPage && requestedEventsBeforeMs === null
          ? acceptedPage.items.slice(0, MONITORING_EVENTS_RETENTION_LIMIT)
          : resolveMonitoringDisplayEventItems({
              analyticsData: null,
              currentPageItems: acceptedPage?.items ?? null,
              eventsPageItems: eventItems.length ? eventItems : currentPage.items,
              eventsBeforeMs: requestedEventsBeforeMs,
              dataStale: false,
            });
      return items.filter(
        (item) =>
          item.timestamp_ms >= analyticsBounds.startMs && item.timestamp_ms < analyticsBounds.endMs
      );
    }
    return resolveMonitoringDisplayEventItems({
      analyticsData,
      currentPageItems: currentPage?.items ?? null,
      eventsPageItems: eventItems,
      eventsBeforeMs: requestedEventsBeforeMs,
      dataStale: analytics.dataStale,
    });
  }, [
    acceptedPage,
    analytics.dataStale,
    analyticsBounds,
    analyticsData,
    currentPage,
    eventItems,
    requestedEventsBeforeMs,
    rollingRange,
  ]);
  const eventsLoadedCount = displayEventItems.length;
  const displayEventsTotalCount = currentPage?.total_count ?? eventsLoadedCount;
  const atEventsRetentionLimit = eventsLoadedCount >= MONITORING_EVENTS_RETENTION_LIMIT;
  const eventsRetentionLimited =
    atEventsRetentionLimit &&
    (Boolean(currentPage?.has_more) || displayEventsTotalCount > MONITORING_EVENTS_RETENTION_LIMIT);
  const nextBeforeMs = currentPage?.next_before_ms ?? 0;
  const nextBeforeId = currentPage?.next_before_id ?? null;
  const canLoadMoreEvents =
    activeDataTab === 'realtime' &&
    analytics.enabled &&
    !atEventsRetentionLimit &&
    Boolean(currentPage?.has_more) &&
    nextBeforeMs > 0;
  const repeatsRequestedCursor =
    nextBeforeMs === requestedEventsBeforeMs && nextBeforeId === requestedEventsBeforeId;
  const canAppendEvents = canLoadMoreEvents && Boolean(acceptedPage) && !repeatsRequestedCursor;
  // A stale page can justify retrying the current root (or a failed append), but
  // its cursor must never advance pagination for the new rolling window.
  const canRetryEvents =
    canLoadMoreEvents &&
    rollingRange &&
    !acceptedPage &&
    (requestedEventsBeforeMs === null || repeatsRequestedCursor);
  const displayEventsHasMore = canAppendEvents || canRetryEvents;

  useEffect(() => {
    const page = acceptedPage;
    if (!page) return;
    const requestBeforeMs = requestedEventsBeforeMs;
    const requestBeforeId = requestedEventsBeforeId;
    const pageKey = buildEventsPageKey(
      eventsScopeKey,
      requestBeforeMs,
      page.items,
      page.next_before_ms
    );
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setEventsPageState((previous) => {
        const base =
          previous.scopeKey === eventsScopeKey ? previous : createEventsPageState(eventsScopeKey);
        const replace = rollingRange && requestBeforeMs === null;
        if (!replace && base.lastPageKey === pageKey) return base;
        const items = replace
          ? page.items.slice(0, MONITORING_EVENTS_RETENTION_LIMIT)
          : mergeMonitoringEventsPageItems(base.items, page.items, requestBeforeMs);
        return {
          scopeKey: eventsScopeKey,
          beforeMs: requestBeforeMs,
          beforeId: requestBeforeId,
          items,
          loadingMore: false,
          lastPageKey: pageKey,
        };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [
    acceptedPage,
    eventsScopeKey,
    requestedEventsBeforeId,
    requestedEventsBeforeMs,
    rollingRange,
  ]);

  useEffect(() => {
    if (analytics.error) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        setEventsPageState((previous) =>
          previous.loadingMore ? { ...previous, loadingMore: false } : previous
        );
      });
      return () => {
        cancelled = true;
      };
    }
  }, [analytics.error]);

  useEffect(() => {
    if (activeDataTab !== 'realtime') {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        setEventsPageState((previous) => resetMonitoringEventsPageCursor(previous));
      });
      return () => {
        cancelled = true;
      };
    }
  }, [activeDataTab]);

  const refreshAnalytics = analytics.refresh;
  const loadMoreEvents = useCallback(() => {
    if (analytics.loading || eventsLoadingMore) return;
    if (canRetryEvents) {
      void refreshAnalytics({ force: true });
      return;
    }
    if (!canAppendEvents) return;
    setEventsPageState((previous) => {
      if (
        previous.scopeKey !== eventsScopeKey ||
        previous.loadingMore ||
        previous.beforeMs !== requestedEventsBeforeMs ||
        previous.beforeId !== requestedEventsBeforeId
      ) {
        return previous;
      }
      return { ...previous, beforeMs: nextBeforeMs, beforeId: nextBeforeId, loadingMore: true };
    });
  }, [
    analytics.loading,
    canAppendEvents,
    canRetryEvents,
    eventsLoadingMore,
    eventsScopeKey,
    nextBeforeId,
    nextBeforeMs,
    refreshAnalytics,
    requestedEventsBeforeId,
    requestedEventsBeforeMs,
  ]);

  const allRows = useMemo(() => {
    const details = analyticsData
      ? buildUsageDetailsFromAnalyticsEvents(displayEventItems)
      : collectUsageDetailsWithEndpoint(usage);
    return buildEventRows(
      details,
      authMetaMap,
      authFileMap,
      sourceInfoMap,
      channelByAuthIndex,
      modelPrices,
      apiKeyDisplayMap
    ).sort((left, right) => right.timestampMs - left.timestampMs);
  }, [
    apiKeyDisplayMap,
    authFileMap,
    authMetaMap,
    channelByAuthIndex,
    analyticsData,
    displayEventItems,
    modelPrices,
    sourceInfoMap,
    usage,
  ]);

  const rollingNowMs = rollingRange ? analyticsNowMs : undefined;
  const rangeFilteredRows = useMemo(
    () =>
      buildRangeFilteredRows(
        allRows,
        timeRange,
        customTimeRange,
        searchQuery,
        searchApiKeyHash,
        rollingNowMs
      ),
    [allRows, customTimeRange, rollingNowMs, searchApiKeyHash, searchQuery, timeRange]
  );
  const filteredRows = useMemo(
    () => buildScopeFilteredRows(rangeFilteredRows, scopeFilters),
    [rangeFilteredRows, scopeFilters]
  );
  const statsRows = useMemo(() => filteredRows.filter(shouldIncludeInStats), [filteredRows]);

  const summary = useMemo(
    () =>
      currentAnalyticsData?.summary
        ? buildSummaryFromAnalytics(currentAnalyticsData.summary)
        : buildMonitoringSummary(statsRows),
    [currentAnalyticsData, statsRows]
  );
  const timelineData = useMemo(
    () =>
      currentAnalyticsData?.timeline
        ? {
            granularity:
              currentAnalyticsData.granularity === 'hour' ? ('hour' as const) : ('day' as const),
            points: buildTimelineFromAnalytics(
              currentAnalyticsData.timeline,
              currentAnalyticsData.granularity,
              timeRange
            ),
          }
        : buildTimeline(statsRows, timeRange, analyticsNowMs, customTimeRange),
    [analyticsNowMs, currentAnalyticsData, customTimeRange, statsRows, timeRange]
  );
  const hourlyDistribution = useMemo(
    () =>
      currentAnalyticsData?.hourly_distribution
        ? buildHourlyDistributionFromAnalytics(currentAnalyticsData.hourly_distribution)
        : buildHourlyDistribution(statsRows),
    [currentAnalyticsData, statsRows]
  );
  const modelShareRows = useMemo(
    () =>
      currentAnalyticsData?.model_share
        ? buildModelShareRowsFromAnalytics(
            currentAnalyticsData.model_share,
            currentAnalyticsData.model_stats
          )
        : buildModelShareRows(statsRows),
    [currentAnalyticsData, statsRows]
  );
  const channelRows = useMemo(
    () =>
      currentAnalyticsData?.channel_share
        ? buildChannelRowsFromAnalytics(
            currentAnalyticsData.channel_share,
            authMetaMap,
            authFileMap,
            sourceInfoMap,
            channelByAuthIndex
          )
        : buildChannelRows(statsRows),
    [currentAnalyticsData, authFileMap, authMetaMap, channelByAuthIndex, sourceInfoMap, statsRows]
  );
  const modelRows = useMemo(
    () =>
      currentAnalyticsData?.model_stats
        ? buildModelRowsFromAnalytics(currentAnalyticsData.model_stats)
        : buildModelRows(statsRows),
    [currentAnalyticsData, statsRows]
  );
  const failureSourceRows = useMemo(
    () =>
      currentAnalyticsData?.failure_sources
        ? buildFailureSourceRowsFromAnalytics(
            currentAnalyticsData.failure_sources,
            authMetaMap,
            authFileMap,
            sourceInfoMap,
            channelByAuthIndex
          )
        : buildFailureSourceRows(statsRows),
    [currentAnalyticsData, authFileMap, authMetaMap, channelByAuthIndex, sourceInfoMap, statsRows]
  );
  const taskBuckets = useMemo(
    () =>
      currentAnalyticsData?.task_buckets
        ? buildTaskBucketsFromAnalytics(
            currentAnalyticsData.task_buckets,
            authMetaMap,
            authFileMap,
            sourceInfoMap,
            channelByAuthIndex
          )
        : buildTaskBuckets(statsRows),
    [currentAnalyticsData, authFileMap, authMetaMap, channelByAuthIndex, sourceInfoMap, statsRows]
  );
  const recentFailures = useMemo(
    () =>
      currentAnalyticsData?.recent_failures
        ? buildFailureRowsFromAnalytics(
            currentAnalyticsData.recent_failures,
            authMetaMap,
            authFileMap,
            sourceInfoMap,
            channelByAuthIndex
          )
        : buildFailureRows(statsRows),
    [currentAnalyticsData, authFileMap, authMetaMap, channelByAuthIndex, sourceInfoMap, statsRows]
  );
  const accountRows = useMemo(
    () =>
      currentAnalyticsData?.account_stats
        ? buildAccountRowsFromAnalytics(
            currentAnalyticsData.account_stats,
            authMetaMap,
            authFileMap,
            sourceInfoMap,
            channelByAuthIndex
          )
        : buildAccountRows(filteredRows),
    [
      currentAnalyticsData,
      authFileMap,
      authMetaMap,
      channelByAuthIndex,
      filteredRows,
      sourceInfoMap,
    ]
  );
  const apiKeyRows = useMemo(
    () =>
      currentAnalyticsData?.api_key_stats
        ? buildApiKeyRowsFromAnalytics(
            currentAnalyticsData.api_key_stats,
            authMetaMap,
            authFileMap,
            sourceInfoMap,
            channelByAuthIndex,
            apiKeyDisplayMap
          )
        : buildApiKeyRows(filteredRows, apiKeyDisplayMap),
    [
      apiKeyDisplayMap,
      currentAnalyticsData,
      authFileMap,
      authMetaMap,
      channelByAuthIndex,
      filteredRows,
      sourceInfoMap,
    ]
  );
  const fallbackFilterOptions = useMemo<MonitoringFilterOptions>(() => {
    const fallbackAccountRows = buildAccountRows(rangeFilteredRows);
    const fallbackApiKeyRows = buildApiKeyRows(rangeFilteredRows, apiKeyDisplayMap);
    return {
      accountRows: fallbackAccountRows,
      apiKeyRows: fallbackApiKeyRows,
      accountCount: fallbackAccountRows.length,
      apiKeyCount: fallbackApiKeyRows.length,
      providers: uniqueOptionValues(rangeFilteredRows.map((row) => row.provider)),
      models: uniqueOptionValues(rangeFilteredRows.map((row) => row.model)),
      channels: uniqueOptionValues(rangeFilteredRows.map((row) => row.channel)),
      headerTraceIds: uniqueOptionValues(rangeFilteredRows.map((row) => row.headerTraceId)),
    };
  }, [apiKeyDisplayMap, rangeFilteredRows]);
  const analyticsFilterOptions =
    currentFilterSelectorsData?.filter_options ?? currentAnalyticsData?.filter_options;
  const filterOptions = useMemo(() => {
    const selectorOptions = analyticsFilterOptions
      ? buildFilterOptionsFromAnalytics(
          analyticsFilterOptions,
          authMetaMap,
          authFileMap,
          sourceInfoMap,
          channelByAuthIndex,
          apiKeyDisplayMap
        )
      : null;
    const mergedAccountRows = mergeMonitoringAccountOptionRows(
      accountRows,
      selectorOptions?.accountRows ?? [],
      fallbackFilterOptions.accountRows
    );
    const mergedApiKeyRows = mergeMonitoringApiKeyOptionRows(
      apiKeyRows,
      selectorOptions?.apiKeyRows ?? [],
      fallbackFilterOptions.apiKeyRows
    );
    return {
      accountRows: mergedAccountRows,
      apiKeyRows: mergedApiKeyRows,
      accountCount: analyticsFilterOptions
        ? (analyticsFilterOptions.account_count ?? selectorOptions?.accountRows.length ?? 0)
        : mergedAccountRows.length,
      apiKeyCount: analyticsFilterOptions
        ? (analyticsFilterOptions.api_key_count ?? selectorOptions?.apiKeyRows.length ?? 0)
        : mergedApiKeyRows.length,
      providers: uniqueOptionValues([
        ...(selectorOptions?.providers ?? []),
        ...fallbackFilterOptions.providers,
      ]),
      models: uniqueOptionValues([
        ...(selectorOptions?.models ?? []),
        ...fallbackFilterOptions.models,
      ]),
      channels: uniqueOptionValues([
        ...(selectorOptions?.channels ?? []),
        ...fallbackFilterOptions.channels,
      ]),
      headerTraceIds: uniqueOptionValues([
        ...(selectorOptions?.headerTraceIds ?? []),
        ...fallbackFilterOptions.headerTraceIds,
      ]),
    };
  }, [
    apiKeyDisplayMap,
    authFileMap,
    authMetaMap,
    accountRows,
    apiKeyRows,
    channelByAuthIndex,
    analyticsFilterOptions,
    fallbackFilterOptions,
    sourceInfoMap,
  ]);

  const rollingRangeBounds =
    rollingNowMs === undefined ? undefined : (analyticsBounds ?? undefined);
  const computedPresentationSnapshot = useMemo<MonitoringPresentationSnapshot>(
    () => ({
      summary,
      coverage: currentAnalyticsData?.coverage,
      timeline: timelineData.points,
      timelineGranularity: timelineData.granularity,
      hourlyDistribution,
      modelShareRows,
      channelRows,
      modelRows,
      failureSourceRows,
      taskBuckets,
      recentFailures,
      accountRows,
      apiKeyRows,
      filterOptions,
      filteredRows,
      eventsHasMore: displayEventsHasMore,
      eventsLoadingMore,
      eventsRetentionLimited,
      eventsTotalCount: displayEventsTotalCount,
      eventsLoadedCount,
      lastRefreshedAt: analytics.lastRefreshedAt,
      rollingRangeBounds,
    }),
    [
      analytics.lastRefreshedAt,
      accountRows,
      apiKeyRows,
      channelRows,
      currentAnalyticsData?.coverage,
      displayEventsHasMore,
      displayEventsTotalCount,
      eventsLoadedCount,
      eventsLoadingMore,
      eventsRetentionLimited,
      failureSourceRows,
      filterOptions,
      filteredRows,
      hourlyDistribution,
      modelRows,
      modelShareRows,
      recentFailures,
      rollingRangeBounds,
      summary,
      taskBuckets,
      timelineData.granularity,
      timelineData.points,
    ]
  );

  useEffect(() => {
    if (analytics.dataStale) return;

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setPresentationSnapshotStore((previous) => {
        if (
          previous.lastStableSnapshot === computedPresentationSnapshot &&
          previous.cachedSnapshots.get(analyticsScopeKey) === computedPresentationSnapshot
        ) {
          return previous;
        }

        const cachedSnapshot = withoutMonitoringSnapshotEvents(computedPresentationSnapshot);
        const cachedSnapshots = new Map(previous.cachedSnapshots);
        cachedSnapshots.delete(analyticsScopeKey);
        cachedSnapshots.set(analyticsScopeKey, cachedSnapshot);
        while (cachedSnapshots.size > MONITORING_PRESENTATION_CACHE_LIMIT) {
          const oldestKey = cachedSnapshots.keys().next().value;
          if (oldestKey === undefined) break;
          cachedSnapshots.delete(oldestKey);
        }
        return {
          cachedSnapshots,
          lastStableSnapshot: cachedSnapshot,
        };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [analytics.dataStale, analyticsScopeKey, computedPresentationSnapshot]);

  const presentationResolution = useMemo(
    () =>
      resolveMonitoringPresentationSnapshot({
        computedSnapshot: computedPresentationSnapshot,
        scopeKey: analyticsScopeKey,
        dataStale: analytics.dataStale,
        cachedSnapshots: presentationSnapshotStore.cachedSnapshots,
        lastStableSnapshot: presentationSnapshotStore.lastStableSnapshot,
      }),
    [
      analytics.dataStale,
      computedPresentationSnapshot,
      analyticsScopeKey,
      presentationSnapshotStore.cachedSnapshots,
      presentationSnapshotStore.lastStableSnapshot,
    ]
  );
  const presentationSnapshot = presentationResolution.snapshot;

  const metadata = useMemo<MonitoringMetadata>(() => {
    const planTypes = Array.from(
      new Set(uniqueAuthMeta.map((item) => item.planType).filter((item) => item && item !== '-'))
    ).sort();

    return {
      totalAuthFiles: authFiles.length,
      activeAuthFiles: uniqueAuthMeta.filter(
        (item) => !item.disabled && !item.unavailable && item.status === 'active'
      ).length,
      unavailableAuthFiles: uniqueAuthMeta.filter((item) => item.unavailable).length,
      runtimeOnlyAuthFiles: uniqueAuthMeta.filter((item) => item.runtimeOnly).length,
      totalChannels: channels.length,
      enabledChannels: channels.filter((item) => !item.disabled).length,
      configuredModels: Array.from(new Set(channels.flatMap((item) => item.modelNames))).length,
      planTypes,
    };
  }, [authFiles.length, channels, uniqueAuthMeta]);

  const statusChips = useMemo(() => buildStatusChips(metadata), [metadata]);

  return {
    loading: loading || analytics.loading,
    error: [error, analytics.error, filterSelectorsAnalytics.error].filter(Boolean).join('；'),
    authFiles,
    authFilesLoaded,
    channels,
    channelsLoaded,
    summary: presentationSnapshot.summary,
    coverage: presentationSnapshot.coverage,
    metadata,
    statusChips,
    timeline: presentationSnapshot.timeline,
    timelineGranularity: presentationSnapshot.timelineGranularity,
    hourlyDistribution: presentationSnapshot.hourlyDistribution,
    modelShareRows: presentationSnapshot.modelShareRows,
    channelRows: presentationSnapshot.channelRows,
    modelRows: presentationSnapshot.modelRows,
    failureSourceRows: presentationSnapshot.failureSourceRows,
    taskBuckets: presentationSnapshot.taskBuckets,
    recentFailures: presentationSnapshot.recentFailures,
    accountRows: presentationSnapshot.accountRows,
    apiKeyRows: presentationSnapshot.apiKeyRows,
    filterOptions: presentationSnapshot.filterOptions,
    filteredRows: presentationSnapshot.filteredRows,
    eventsHasMore: presentationSnapshot.eventsHasMore,
    eventsLoadingMore: presentationSnapshot.eventsLoadingMore,
    eventsRetentionLimited: presentationSnapshot.eventsRetentionLimited,
    eventsTotalCount: presentationSnapshot.eventsTotalCount,
    eventsLoadedCount: presentationSnapshot.eventsLoadedCount,
    lastRefreshedAt: presentationSnapshot.lastRefreshedAt,
    rollingRangeBounds: presentationSnapshot.rollingRangeBounds,
    isTransitioningScope: analytics.dataStale,
    hasPresentationSnapshot: presentationResolution.hasPresentationSnapshot,
    advanceRangeClock,
    refreshMeta,
    loadMoreEvents,
  };
}
