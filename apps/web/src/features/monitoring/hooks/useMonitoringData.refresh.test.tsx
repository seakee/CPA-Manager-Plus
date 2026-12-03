import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  monitoringAnalyticsApi,
  type MonitoringAnalyticsEventRow,
  type MonitoringAnalyticsRequest,
  type MonitoringAnalyticsResponse,
} from '@/services/api/usageService';
import type { MonitoringTimeRange } from '../model/types';
import { useMonitoringData, type UseMonitoringDataReturn } from './useMonitoringData';

vi.mock('@/hooks/useRequestMonitoringAvailability', () => ({
  useRequestMonitoringAvailability: () => ({
    available: true,
    checking: false,
    serviceBase: 'http://manager.local',
  }),
}));
vi.mock('@/stores', () => ({
  useAuthStore: (select: (state: { apiBase: string; managementKey: string }) => unknown) =>
    select({ apiBase: 'http://manager.local', managementKey: 'test' }),
}));
vi.mock('../services/monitoringMetaService', () => ({
  loadMonitoringMetaPayload: async () => ({
    authFiles: [],
    channels: [],
    authFilesLoaded: true,
    channelsLoaded: true,
    error: '',
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const start = new Date(2026, 7, 28, 12).getTime();
const hourMs = 3_600_000;
const modelPrices = {};
const scopeFilters = {};

const event = (timestamp_ms: number): MonitoringAnalyticsEventRow => ({
  event_hash: `event-${timestamp_ms}`,
  timestamp_ms,
  model: 'model-a',
  endpoint: '/v1/responses',
  method: 'POST',
  path: '/v1/responses',
  auth_index: 'auth-a',
  source: 'a.json',
  source_hash: 'source-a',
  api_key_hash: 'key-a',
  account_snapshot: '',
  auth_label_snapshot: '',
  auth_provider_snapshot: 'codex',
  input_tokens: 1,
  output_tokens: 1,
  cached_tokens: 0,
  cache_read_tokens: 0,
  cache_creation_tokens: 0,
  reasoning_tokens: 0,
  total_tokens: 2,
  latency_ms: 100,
  failed: false,
});

interface AnalyticsRead {
  request: MonitoringAnalyticsRequest;
  signal?: AbortSignal;
  resolve: (response: MonitoringAnalyticsResponse) => void;
  reject: (error: Error) => void;
}

describe('realtime events during monitoring refresh', () => {
  let renderer: ReactTestRenderer | undefined;
  let latest: UseMonitoringDataReturn;
  let now: number;
  let reads: AnalyticsRead[];

  function Harness({
    timeRange,
    searchQuery = '',
    connectionScopeKey = 'connection-a',
  }: {
    timeRange: MonitoringTimeRange;
    searchQuery?: string;
    connectionScopeKey?: string;
  }) {
    const result = useMonitoringData({
      config: null,
      connectionScopeKey,
      modelPrices,
      scopeFilters,
      timeRange,
      searchQuery,
      activeDataTab: 'realtime',
    });
    useEffect(() => {
      latest = result;
    }, [result]);
    return null;
  }

  const render = async (timeRange: MonitoringTimeRange, search?: string, connection?: string) => {
    await act(async () => {
      const harness = (
        <Harness timeRange={timeRange} searchQuery={search} connectionScopeKey={connection} />
      );
      if (renderer) renderer.update(harness);
      else renderer = create(harness);
    });
  };

  const refresh = async () => {
    now += 30_000;
    await act(async () => {
      await latest.refreshMeta(false);
    });
  };

  const succeed = async (
    read: AnalyticsRead,
    timestamps: number[],
    hasMore = false,
    total = timestamps.length + Number(hasMore),
    nextBeforeId = hasMore ? 7 : undefined
  ) => {
    await act(async () => {
      read.resolve({
        generated_at_ms: now,
        granularity: 'hour',
        events: {
          items: timestamps.map(event),
          has_more: hasMore,
          next_before_ms: hasMore ? timestamps[timestamps.length - 1] : 0,
          next_before_id: nextBeforeId,
          total_count: total,
        },
      });
    });
  };

  const observe = () => ({
    timestamps: latest.filteredRows.map((row) => row.timestampMs),
    loaded: latest.eventsLoadedCount,
    total: latest.eventsTotalCount,
  });

  beforeEach(() => {
    now = start;
    reads = [];
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    vi.spyOn(monitoringAnalyticsApi, 'getAnalytics').mockImplementation(
      async (_serviceBase, _managementKey, request, signal) => {
        if (request.include?.filter_selectors) return { generated_at_ms: now, granularity: 'hour' };
        return new Promise((resolve, reject) => reads.push({ request, signal, resolve, reject }));
      }
    );
  });

  afterEach(async () => {
    await act(async () => renderer?.unmount());
    renderer = undefined;
    vi.restoreAllMocks();
  });

  it.each(['today', '5h', '10h'] as const)(
    'keeps a successful %s snapshot through pending and failed refreshes, then recovers',
    async (range) => {
      const old = start - 1_000;
      await render(range);
      expect(observe()).toEqual({ timestamps: [], loaded: 0, total: 0 });
      await succeed(reads[0], [old]);
      expect(observe()).toEqual({ timestamps: [old], loaded: 1, total: 1 });

      await refresh();
      expect(reads).toHaveLength(2);
      expect(reads[1].request).toMatchObject({ to_ms: now, include: { granularity: 'hour' } });
      if (range !== 'today') {
        expect(reads[1].request.from_ms).toBe(now - parseInt(range) * hourMs);
      }
      expect.soft(observe()).toEqual({ timestamps: [old], loaded: 1, total: 1 });
      await act(async () => reads[1].reject(new Error('temporary outage')));
      expect(latest.error).toContain('temporary outage');
      expect.soft(observe()).toEqual({ timestamps: [old], loaded: 1, total: 1 });

      await refresh();
      const fresh = now - 1_000;
      await succeed(reads[2], range === 'today' ? [fresh, old] : [fresh]);
      expect(latest.error).toBe('');
      expect(observe()).toEqual(
        range === 'today'
          ? { timestamps: [fresh, old], loaded: 2, total: 2 }
          : { timestamps: [fresh], loaded: 1, total: 1 }
      );
      if (range === 'today') return;

      await refresh();
      await succeed(reads[3], []);
      expect(observe()).toEqual({ timestamps: [], loaded: 0, total: 0 });
    }
  );

  it.each(['5h', '10h'] as const)(
    'drops expired %s events and ignores an older refresh after the newest one wins',
    async (range) => {
      const expired = start - parseInt(range) * hourMs;
      const valid = start - 1_000;
      await render(range);
      await succeed(reads[0], [valid, expired]);
      expect(observe()).toEqual({ timestamps: [valid, expired], loaded: 2, total: 2 });

      await refresh();
      expect.soft(observe()).toEqual({ timestamps: [valid], loaded: 1, total: 2 });
      await refresh();
      expect(reads).toHaveLength(3);
      expect(reads[1].signal?.aborted).toBe(true);
      const replacement = now - 1_000;
      await succeed(reads[2], [replacement]);
      await succeed(reads[1], [valid]);
      expect(observe()).toEqual({ timestamps: [replacement], loaded: 1, total: 1 });
    }
  );

  it('retains loaded pages until a root refresh succeeds and then ignores obsolete pagination', async () => {
    const recent = start - 1_000;
    const older = start - 2_000;
    await render('5h');
    await succeed(reads[0], [recent], true);
    await act(async () => latest.loadMoreEvents());
    expect(reads[1].request.include?.events_page).toMatchObject({
      before_ms: recent,
      before_id: 7,
    });
    await succeed(reads[1], [older], true);
    expect(observe()).toEqual({ timestamps: [recent, older], loaded: 2, total: 2 });
    await act(async () => latest.loadMoreEvents());
    expect(reads[2].request.include?.events_page?.before_ms).toBe(older);

    await refresh();
    expect.soft(observe()).toEqual({ timestamps: [recent, older], loaded: 2, total: 2 });
    expect(reads[3].request.include?.events_page?.before_ms).toBeNull();
    expect(reads[2].signal?.aborted).toBe(true);
    await act(async () => reads[3].reject(new Error('temporary outage')));
    expect(observe()).toEqual({ timestamps: [recent, older], loaded: 2, total: 2 });
    await act(async () => latest.loadMoreEvents());
    expect(reads[4].request).toEqual(reads[3].request);
    await succeed(reads[4], []);
    await succeed(reads[2], [start - 3_000]);
    expect(observe()).toEqual({ timestamps: [], loaded: 0, total: 0 });
  });

  it.each([
    ['5h', 3, true],
    ['5h', 4, true],
    ['10h', 3, true],
    ['10h', 4, true],
    ['5h', 4, false],
    ['10h', 4, false],
  ] as const)(
    'keeps %s pages through a failed root refresh (%i pages, expires=%s)',
    async (range, pages, expires) => {
      const count = pages * 500;
      const timestamps = Array.from({ length: count }, (_, i) =>
        expires && i === count - 1 ? start - parseInt(range) * hourMs + 15_000 : start - 1_000 - i
      );
      await render(range);
      for (let page = 0; page < pages; page++) {
        const offset = page * 500;
        if (page) await act(async () => latest.loadMoreEvents());
        expect(reads[page].request.include?.events_page).toMatchObject({
          limit: 500,
          before_ms: page ? timestamps[offset - 1] : null,
          before_id: page ? count - offset + 1 : null,
        });
        await succeed(
          reads[page],
          timestamps.slice(offset, offset + 500),
          true,
          count + 1,
          count - offset - 500 + 1
        );
      }
      expect(latest.eventsLoadedCount).toBe(count);
      expect(latest.eventsRetentionLimited).toBe(count === 2_000);
      expect(latest.eventsHasMore).toBe(count < 2_000);

      await refresh();
      const root = reads[pages];
      expect(root.request.include?.events_page).toMatchObject({ before_ms: null, before_id: null });
      const retained = {
        timestamps: expires ? timestamps.slice(0, -1) : timestamps,
        loaded: count - Number(expires),
        total: count + 1,
      };
      expect(observe()).toEqual(retained);
      await act(async () => root.reject(new Error('temporary outage')));
      expect(latest.error).toContain('temporary outage');
      expect(observe()).toEqual(retained);
      expect(latest.eventsRetentionLimited).toBe(!expires);
      expect(latest.eventsHasMore).toBe(expires);
      expect(latest.loading || latest.eventsLoadingMore).toBe(false);
      await act(async () => latest.loadMoreEvents());
      if (!expires) {
        expect(reads).toHaveLength(pages + 1);
        return;
      }

      expect(reads).toHaveLength(pages + 2);
      expect(reads[pages + 1].request).toEqual(root.request);
      expect(observe()).toEqual(retained);
      const fresh = now - 1_000;
      await succeed(reads[pages + 1], [fresh], true, 2, 73);
      expect(observe()).toEqual({ timestamps: [fresh], loaded: 1, total: 2 });
      expect(latest.eventsHasMore).toBe(true);
      await act(async () => latest.loadMoreEvents());
      expect(reads[pages + 2].request.include?.events_page).toMatchObject({
        before_ms: fresh,
        before_id: 73,
      });
      await succeed(reads[pages + 2], [fresh - 1], false, 2);
      expect(observe()).toEqual({ timestamps: [fresh, fresh - 1], loaded: 2, total: 2 });
      expect(latest.eventsHasMore).toBe(false);
    }
  );

  it('retries the same cursor after an append fails without dropping the loaded page', async () => {
    const recent = start - 1_000;
    await render('5h');
    await succeed(reads[0], [recent], true);
    await act(async () => latest.loadMoreEvents());
    const append = reads[1];
    await act(async () => append.reject(new Error('temporary outage')));
    expect(observe()).toEqual({ timestamps: [recent], loaded: 1, total: 2 });
    expect(latest.eventsHasMore).toBe(true);
    await act(async () => latest.loadMoreEvents());
    expect(reads[2].request).toEqual(append.request);
    await succeed(reads[2], [recent - 1], false, 2);
    expect(observe()).toEqual({ timestamps: [recent, recent - 1], loaded: 2, total: 2 });
    expect(latest.eventsHasMore).toBe(false);
  });

  it.each([false, true])(
    'does not advertise an action without a usable cursor (has_more=%s)',
    async (hasMore) => {
      await render('5h');
      await succeed(reads[0], [start - 1_000]);
      await refresh();
      await act(async () => reads[1].reject(new Error('temporary outage')));
      expect(latest.eventsHasMore).toBe(false);
      await act(async () => latest.loadMoreEvents());
      expect(reads).toHaveLength(2);

      await refresh();
      await act(async () =>
        reads[2].resolve({
          generated_at_ms: now,
          granularity: 'hour',
          events: {
            items: [event(now - 1_000)],
            has_more: hasMore,
            next_before_ms: 0,
            total_count: 1,
          },
        })
      );
      expect(latest.eventsLoadedCount).toBe(1);
      expect(latest.eventsHasMore).toBe(false);
      await act(async () => latest.loadMoreEvents());
      expect(reads).toHaveLength(3);
    }
  );

  it.each([
    ['preset', '10h', '', 'connection-a'],
    ['search', '5h', 'model-a', 'connection-a'],
    ['connection', '5h', '', 'connection-b'],
  ] as const)('isolates rolling events across a %s change', async (_kind, range, search, scope) => {
    const initial = start - 2_000;
    await render('5h');
    await succeed(reads[0], [initial]);
    expect(observe()).toEqual({ timestamps: [initial], loaded: 1, total: 1 });
    await refresh();

    await render(range, search, scope);
    expect.soft(observe()).toEqual({ timestamps: [], loaded: 0, total: 0 });
    expect(reads).toHaveLength(3);
    expect(reads[1].signal?.aborted).toBe(true);
    const replacement = now - 1_000;
    await succeed(reads[2], [replacement]);
    await succeed(reads[1], [initial]);
    expect(observe()).toEqual({ timestamps: [replacement], loaded: 1, total: 1 });
  });
});
