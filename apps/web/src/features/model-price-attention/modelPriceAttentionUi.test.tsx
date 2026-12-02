import type { TFunction } from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import enLocale from '@/i18n/locales/en.json';
import zhCnLocale from '@/i18n/locales/zh-CN.json';
import zhTwLocale from '@/i18n/locales/zh-TW.json';
import ruLocale from '@/i18n/locales/ru.json';
import { UsageMetricsCard } from '@/features/dashboard/components/UsageMetricsCard';
import { MonitoringActionBar } from '@/features/monitoring/components/MonitoringActionBar';
import {
  UsageSummaryCardView,
  UsageSummaryGrid,
} from '@/features/usage-analytics/components/UsageSummaryCards';
import type {
  UsageRankRow,
  UsageSummaryDelta,
  UsageSummaryMetrics,
} from '@/features/usage-analytics/usageAnalyticsModel';
import {
  buildCredentialDetailCards,
  buildUsageApiKeySummaryCards,
  buildUsageEntitySummaryCards,
  buildUsageHeatmapSummaryCards,
  buildUsageModelSummaryCards,
  buildUsageOverviewSummaryCards,
  buildUsageTrendSummaryCards,
} from '@/features/usage-analytics/usageAnalyticsPresentation';
import type { DashboardSummaryResponse } from '@/services/api/usageService';

const mockAttentionState = {
  runtimeModels: [] as string[],
  unpricedModels: [] as string[],
  acknowledgedModels: [] as string[],
  pendingModels: [] as string[],
  loading: false,
  lastCheckedAtMs: null as number | null,
  pendingCount: 0,
  hasAttention: false,
  modelPricesAvailable: true,
  check: vi.fn(),
  capturePendingSnapshot: vi.fn(),
  acknowledgeSnapshot: vi.fn(),
};

vi.mock('react-router-dom', () => ({
  Link: ({ children, to, ...props }: Record<string, unknown>) => (
    <a href={String(to ?? '')} data-to={String(to ?? '')} {...props}>
      {children as React.ReactNode}
    </a>
  ),
}));

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: vi.fn() },
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'usage_stats.model_price_settings_short') return 'Model Prices';
      if (key === 'usage_stats.model_price_settings') return 'Model Price Settings';
      if (key === 'usage_stats.model_price_attention_tooltip') {
        return `Discovered ${options?.count ?? 0} new models awaiting price sync`;
      }
      return key;
    },
  }),
}));

vi.mock('@/features/model-price-attention/useModelPriceAttention', () => ({
  useModelPriceAttention: () => mockAttentionState,
}));

const noopTranslate = ((key: string) => key) as TFunction;

const sampleUsageSummary: UsageSummaryMetrics = {
  requestCount: 100,
  totalTokens: 50_000,
  inputTokens: 30_000,
  outputTokens: 20_000,
  cachedTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  estimatedCost: 5.0,
  averageCostPerCall: 0.05,
  successRate: 0.95,
  failureCount: 5,
  averageLatencyMs: 250,
  p95LatencyMs: 500,
  p95TtftMs: null,
  rpm30m: 10,
  tpm30m: 5000,
};

const sampleSummaryDelta: UsageSummaryDelta = {
  hasComparison: true,
  requestCount: 0.1,
  totalTokens: 0.05,
  estimatedCost: 0.15,
};

const sampleRankRow: UsageRankRow = {
  id: 'gpt-4o',
  label: 'gpt-4o',
  requestCount: 100,
  successCount: 95,
  failureCount: 5,
  successRate: 0.95,
  totalTokens: 50_000,
  inputTokens: 30_000,
  outputTokens: 20_000,
  cachedTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  estimatedCost: 5.0,
  averageLatencyMs: 250,
  share: 1,
};

describe('Cross-page model price attention UI mount points', () => {
  beforeEach(() => {
    mockAttentionState.modelPricesAvailable = true;
    mockAttentionState.pendingModels = ['new-model-1', 'new-model-2'];
    mockAttentionState.pendingCount = 2;
    mockAttentionState.hasAttention = true;
  });

  describe('Dashboard UsageMetricsCard', () => {
    const sampleSummary: DashboardSummaryResponse = {
      generated_at_ms: 1_700_000_000_000,
      window: {
        today_start_ms: 1_699_920_000_000,
        now_ms: 1_700_000_000_000,
        rolling_30m_start_ms: 1_699_998_200_000,
      },
      today: {
        total_calls: 100,
        success_calls: 95,
        failure_calls: 5,
        success_rate: 0.95,
        input_tokens: 30_000,
        output_tokens: 20_000,
        cached_tokens: 0,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: 50_000,
        total_cost: 1.25,
        average_latency_ms: 300,
        zero_token_calls: 0,
      },
      rolling_30m: {
        total_calls: 30,
        total_tokens: 5000,
        rpm: 10,
        tpm: 5000,
      },
      top_models_today: [],
      model_cost_rank: [],
      recent_failures: [],
    };

    it('renders inline attention link inside Today Cost metric card when pending > 0', () => {
      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          <UsageMetricsCard
            summary={sampleSummary}
            topModels={[]}
            modelCostRank={[]}
            loading={false}
            lastRefreshedAt={null}
            mode="metrics-only"
          />
        );
      });

      const links = renderer.root.findAll(
        (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
      );
      expect(links).toHaveLength(1);
      expect(links[0].props['data-to']).toBe('/model-prices?filter=missing');
      expect(links[0].props.title).toBe('Discovered 2 new models awaiting price sync');
    });

    it('does not render inline attention link when pending is 0', () => {
      mockAttentionState.pendingModels = [];
      mockAttentionState.pendingCount = 0;
      mockAttentionState.hasAttention = false;

      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          <UsageMetricsCard
            summary={sampleSummary}
            topModels={[]}
            modelCostRank={[]}
            loading={false}
            lastRefreshedAt={null}
            mode="metrics-only"
          />
        );
      });

      expect(
        renderer.root.findAll(
          (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
        )
      ).toHaveLength(0);
    });
  });

  describe('MonitoringActionBar', () => {
    it('renders action-bar attention link pointing to ?filter=missing with dot when pending > 0', () => {
      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          <MonitoringActionBar
            usageTransferAvailable={false}
            usageExporting={false}
            usageImporting={false}
            loggingToFile={false}
            modelPricesAvailable={true}
            usageImportInputRef={{ current: null }}
            t={noopTranslate}
            onUsageExport={vi.fn()}
            onUsageImportClick={vi.fn()}
            onUsageImportChange={vi.fn()}
          />
        );
      });

      const link = renderer.root.find(
        (node) => node.type === 'a' && node.props['data-testid'] === 'monitoring-model-prices-link'
      );
      expect(link.props['data-to']).toBe('/model-prices?filter=missing');
      expect(link.props['data-has-attention']).toBe(true);
      expect(
        renderer.root.findAllByProps({ 'data-testid': 'model-price-attention-dot' })
      ).toHaveLength(1);
    });
  });

  describe('Usage Analytics UsageSummaryCards (explicit showModelPriceAttention scoping)', () => {
    it('Case A: card with showModelPriceAttention: true renders inline attention link when pending > 0', () => {
      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          <UsageSummaryCardView
            label="Estimated Cost"
            value="$12.34"
            meta="Avg $0.01 / call"
            icon="cost"
            accent="amber"
            showModelPriceAttention={true}
          />
        );
      });

      const links = renderer.root.findAll(
        (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
      );
      expect(links).toHaveLength(1);
      expect(links[0].props['data-to']).toBe('/model-prices?filter=missing');
    });

    it('Case B: card with icon="cost" but WITHOUT showModelPriceAttention does NOT render attention link', () => {
      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          <UsageSummaryCardView
            label="Average Cost / Call"
            value="$0.02"
            meta="Secondary cost card"
            icon="cost"
            accent="amber"
          />
        );
      });

      expect(
        renderer.root.findAll(
          (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
        )
      ).toHaveLength(0);
    });

    it('Case C: multi-cost card groups (Entity, Model, API Key) render at most ONE attention link per grid', () => {
      const entityCards = buildUsageEntitySummaryCards({
        activeAccent: 'blue',
        activeCount: 3,
        activeIcon: 'model',
        activeLabel: 'Active Providers',
        activeMeta: 'Meta',
        locale: 'en',
        summary: sampleUsageSummary,
        t: noopTranslate,
      });

      expect(entityCards.filter((card) => card.icon === 'cost').length).toBeGreaterThanOrEqual(2);
      expect(entityCards.filter((card) => card.showModelPriceAttention)).toHaveLength(1);

      let entityRenderer!: ReactTestRenderer;
      act(() => {
        entityRenderer = create(<UsageSummaryGrid cards={entityCards} />);
      });
      expect(
        entityRenderer.root.findAll(
          (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
        )
      ).toHaveLength(1);

      const modelCards = buildUsageModelSummaryCards({
        locale: 'en',
        modelRows: [sampleRankRow],
        summary: sampleUsageSummary,
        t: noopTranslate,
      });
      expect(modelCards.filter((card) => card.icon === 'cost').length).toBeGreaterThanOrEqual(2);
      expect(modelCards.filter((card) => card.showModelPriceAttention)).toHaveLength(1);

      let modelRenderer!: ReactTestRenderer;
      act(() => {
        modelRenderer = create(<UsageSummaryGrid cards={modelCards} />);
      });
      expect(
        modelRenderer.root.findAll(
          (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
        )
      ).toHaveLength(1);

      const apiKeyCards = buildUsageApiKeySummaryCards({
        apiKeyRows: [sampleRankRow],
        keyAnomalyCount: 0,
        locale: 'en',
        summary: sampleUsageSummary,
        t: noopTranslate,
      });
      expect(apiKeyCards.filter((card) => card.icon === 'cost').length).toBeGreaterThanOrEqual(2);
      expect(apiKeyCards.filter((card) => card.showModelPriceAttention)).toHaveLength(1);

      let apiKeyRenderer!: ReactTestRenderer;
      act(() => {
        apiKeyRenderer = create(<UsageSummaryGrid cards={apiKeyCards} />);
      });
      expect(
        apiKeyRenderer.root.findAll(
          (node) => node.type === 'a' && node.props['data-testid'] === 'inline-model-price-attention-link'
        )
      ).toHaveLength(1);
    });

    it('Case D: every Usage Analytics summary group has exactly one primary card with showModelPriceAttention', () => {
      const overview = buildUsageOverviewSummaryCards({
        anomalyCount: 0,
        locale: 'en',
        reasoningTokens: 0,
        summary: sampleUsageSummary,
        summaryDelta: sampleSummaryDelta,
        t: noopTranslate,
      });
      expect(overview.filter((card) => card.showModelPriceAttention)).toHaveLength(1);

      const trend = buildUsageTrendSummaryCards({
        locale: 'en',
        summaryDelta: sampleSummaryDelta,
        t: noopTranslate,
        timeline: [],
      });
      expect(trend.filter((card) => card.showModelPriceAttention)).toHaveLength(1);

      const heatmap = buildUsageHeatmapSummaryCards({
        locale: 'en',
        summary: sampleUsageSummary,
        t: noopTranslate,
      });
      expect(heatmap.filter((card) => card.showModelPriceAttention)).toHaveLength(1);

      const credential = buildCredentialDetailCards({
        locale: 'en',
        row: sampleRankRow,
        t: noopTranslate,
      });
      expect(credential.filter((card) => card.showModelPriceAttention)).toHaveLength(1);
    });

    it('does not render inline attention link when pending is 0', () => {
      mockAttentionState.pendingModels = [];
      mockAttentionState.pendingCount = 0;
      mockAttentionState.hasAttention = false;

      let renderer!: ReactTestRenderer;
      act(() => {
        renderer = create(
          <UsageSummaryCardView
            label="Estimated Cost"
            value="$12.34"
            meta="Avg $0.01 / call"
            icon="cost"
            accent="amber"
            showModelPriceAttention={true}
          />
        );
      });

      expect(
        renderer.root.findAllByProps({ 'data-testid': 'inline-model-price-attention-link' })
      ).toHaveLength(0);
    });
  });

  describe('Locales consistency for model price attention and navigation label', () => {
    it('defines model_price_settings_short and attention keys across all 4 locales', () => {
      expect(enLocale.usage_stats.model_price_settings_short).toBe('Model Prices');
      expect(zhCnLocale.usage_stats.model_price_settings_short).toBe('模型价格');
      expect(zhTwLocale.usage_stats.model_price_settings_short).toBe('模型定價');
      expect(ruLocale.usage_stats.model_price_settings_short).toBe('Цены моделей');

      expect(enLocale.model_prices.pending_sync_badge).toBeTruthy();
      expect(zhCnLocale.model_prices.pending_sync_badge).toBeTruthy();
      expect(zhTwLocale.model_prices.pending_sync_badge).toBeTruthy();
      expect(ruLocale.model_prices.pending_sync_badge).toBeTruthy();

      expect(enLocale.usage_stats.model_price_attention_tooltip_one).toContain('{{count}}');
      expect(enLocale.usage_stats.model_price_attention_tooltip_other).toContain('{{count}}');
      expect(zhCnLocale.usage_stats.model_price_attention_tooltip_other).toContain('{{count}}');
      expect(zhTwLocale.usage_stats.model_price_attention_tooltip_other).toContain('{{count}}');
      expect(ruLocale.usage_stats.model_price_attention_tooltip_one).toContain('{{count}}');
      expect(ruLocale.usage_stats.model_price_attention_tooltip_few).toContain('{{count}}');
      expect(ruLocale.usage_stats.model_price_attention_tooltip_many).toContain('{{count}}');
      expect(ruLocale.usage_stats.model_price_attention_tooltip_other).toContain('{{count}}');
    });
  });
});
