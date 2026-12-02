import { describe, expect, it, vi, beforeEach } from 'vitest';
import { create, act, type ReactTestRenderer } from 'react-test-renderer';
import { ModelPriceAttentionLink } from './ModelPriceAttentionLink';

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
  Link: ({ children, ...props }: Record<string, unknown>) => (
    <a {...props}>{children as React.ReactNode}</a>
  ),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'usage_stats.model_price_settings_short') return 'Model Prices';
      if (key === 'usage_stats.model_price_settings') return 'Model Price Settings';
      if (key === 'usage_stats.model_price_attention_tooltip') {
        const count = Number(options?.count ?? 0);
        return count === 1
          ? 'Discovered 1 new model awaiting price sync'
          : `Discovered ${count} new models awaiting price sync`;
      }
      return key;
    },
  }),
}));

vi.mock('./useModelPriceAttention', () => ({
  useModelPriceAttention: () => mockAttentionState,
}));

describe('ModelPriceAttentionLink', () => {
  beforeEach(() => {
    mockAttentionState.modelPricesAvailable = true;
    mockAttentionState.pendingModels = [];
    mockAttentionState.pendingCount = 0;
    mockAttentionState.hasAttention = false;
  });

  it('action-bar variant links to /model-prices without dot when pending is 0', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<ModelPriceAttentionLink variant="action-bar" />);
    });

    const link = renderer.root.findByProps({ 'data-testid': 'monitoring-model-prices-link' });
    expect(link.props.to).toBe('/model-prices');
    expect(link.props['data-has-attention']).toBe(false);
    expect(link.props.title).toBe('Model Price Settings');

    // Text label should be "Model Prices"
    const spans = link.findAllByType('span');
    expect(spans.some((s) => s.children.includes('Model Prices'))).toBe(true);

    // No attention dot
    expect(renderer.root.findAllByProps({ 'data-testid': 'model-price-attention-dot' })).toHaveLength(
      0
    );
  });

  it('action-bar variant links to /model-prices?filter=missing with dot when pending > 0', () => {
    mockAttentionState.pendingModels = ['gpt-5.5', 'claude-4'];
    mockAttentionState.pendingCount = 2;
    mockAttentionState.hasAttention = true;

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<ModelPriceAttentionLink variant="action-bar" />);
    });

    const link = renderer.root.findByProps({ 'data-testid': 'monitoring-model-prices-link' });
    expect(link.props.to).toBe('/model-prices?filter=missing');
    expect(link.props['data-has-attention']).toBe(true);
    expect(link.props.title).toBe('Discovered 2 new models awaiting price sync');

    expect(renderer.root.findAllByProps({ 'data-testid': 'model-price-attention-dot' })).toHaveLength(
      1
    );
  });

  it('inline variant renders nothing when pending is 0', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<ModelPriceAttentionLink variant="inline" />);
    });
    expect(renderer.toJSON()).toBeNull();
  });

  it('inline variant renders icon + dot button linking to /model-prices?filter=missing when pending > 0', () => {
    mockAttentionState.pendingModels = ['gpt-5.5'];
    mockAttentionState.pendingCount = 1;
    mockAttentionState.hasAttention = true;

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<ModelPriceAttentionLink variant="inline" />);
    });

    const link = renderer.root.findByProps({ 'data-testid': 'inline-model-price-attention-link' });
    expect(link.props.to).toBe('/model-prices?filter=missing');
    expect(link.props.title).toBe('Discovered 1 new model awaiting price sync');
    expect(renderer.root.findAllByProps({ 'data-testid': 'model-price-attention-dot' })).toHaveLength(
      1
    );
  });

  it('renders nothing in both variants when modelPricesAvailable is false', () => {
    mockAttentionState.modelPricesAvailable = false;
    mockAttentionState.pendingCount = 3;
    mockAttentionState.hasAttention = false;

    let actionBar!: ReactTestRenderer;
    let inline!: ReactTestRenderer;
    act(() => {
      actionBar = create(<ModelPriceAttentionLink variant="action-bar" />);
      inline = create(<ModelPriceAttentionLink variant="inline" />);
    });

    expect(actionBar.toJSON()).toBeNull();
    expect(inline.toJSON()).toBeNull();
  });
});
