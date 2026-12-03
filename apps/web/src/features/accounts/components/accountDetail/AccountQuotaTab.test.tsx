import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountDetailViewModel } from '@/features/accounts/model/accountDetailViewModel';
import { AccountQuotaTab } from './AccountQuotaTab';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (key === 'codex_quota.reset_credit_expiry_remaining_less_than_minute') {
          return '<1 min';
        }
        if (key === 'codex_quota.reset_credit_expiry_item') {
          return `Credit ${options?.index ?? ''}`;
        }
        if (!options) return key;
        const params = Object.entries(options)
          .map(([name, value]) => `${name}=${String(value)}`)
          .join(',');
        return `${key}:${params}`;
      },
      i18n: {
        language: 'en',
      },
    }),
  };
});

const makeDetailView = (
  availableCount: number | null,
  resetCreditExpiries: AccountDetailViewModel['quota']['resetCreditExpiries'] = []
): AccountDetailViewModel =>
  ({
    identity: {
      rowKey: 'codex.json\u0000auth-1',
      name: 'codex.json',
      provider: 'codex',
      type: 'codex',
      authIndex: 'auth-1',
      account: 'test@example.com',
    },
    quota: {
      windows: [],
      resetCreditsAvailableCount: availableCount,
      resetCreditExpiries,
      cooldown: null,
    },
    history: null,
  } as unknown as AccountDetailViewModel);

describe('AccountQuotaTab initial state', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the initial no-quota state without inventing values from another account', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AccountQuotaTab
          detailView={makeDetailView(0)}
          windowUsageError=""
          historyAvailable={false}
          historyRefreshing
          onRefreshHistory={vi.fn()}
          onResetQuota={vi.fn()}
          resetQuotaDisabled
        />
      );
    });

    const output = JSON.stringify(renderer.toJSON());
    expect(output).toContain('accounts.detail_tab_quota');
    expect(output).not.toMatch(/\d+%/);
    expect(
      renderer.root.findAllByProps({ 'data-quota-reset-credit-expiry': 'credit-1' })
    ).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it('shows FEFO badge on item 0 when multiple credits exist and invokes onResetQuota(credit.id) on row click', () => {
    const onResetQuota = vi.fn();
    const detailView = makeDetailView(2, [
      { id: 'cr_early', expiresAtMs: 1_000_000 + 86_400_000, title: 'Early Bonus' },
      { id: 'cr_late', expiresAtMs: 1_000_000 + 5 * 86_400_000, title: 'Late Bonus' },
    ]);

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AccountQuotaTab
          detailView={detailView}
          windowUsageError=""
          historyAvailable={false}
          historyRefreshing={false}
          onRefreshHistory={vi.fn()}
          onResetQuota={onResetQuota}
          resetQuotaDisabled={false}
        />
      );
    });

    const fefoTags = renderer.root.findAllByProps({ 'data-quota-reset-fefo-tag': 'true' });
    expect(fefoTags).toHaveLength(1);

    const lateButton = renderer.root.findByProps({ 'data-quota-reset-credit-id': 'cr_late' });
    expect(lateButton.type).toBe('button');
    act(() => {
      lateButton.props.onClick();
    });
    expect(onResetQuota).toHaveBeenCalledWith('cr_late');

    const mainButton = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    act(() => {
      mainButton.props.onClick();
    });
    expect(onResetQuota).toHaveBeenLastCalledWith();

    act(() => renderer.unmount());
  });

  it('omits FEFO badge for single credit and renders a disabled button row when resetQuotaDisabled is true', () => {
    const onResetQuota = vi.fn();
    const detailView = makeDetailView(1, [
      { id: 'cr_only', expiresAtMs: 1_000_000 + 86_400_000 },
    ]);

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AccountQuotaTab
          detailView={detailView}
          windowUsageError=""
          historyAvailable={false}
          historyRefreshing={false}
          onRefreshHistory={vi.fn()}
          onResetQuota={onResetQuota}
          resetQuotaDisabled
        />
      );
    });

    expect(renderer.root.findAllByProps({ 'data-quota-reset-fefo-tag': 'true' })).toHaveLength(0);
    const row = renderer.root.findByProps({ 'data-quota-reset-credit-id': 'cr_only' });
    expect(row.type).toBe('button');
    expect(row.props.disabled).toBe(true);
    act(() => {
      row.props.onClick();
    });
    expect(onResetQuota).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });

  it('labels item 0 as Earliest observed when credit list is truncated and renders reset action when hasPendingResetIntent is true', () => {
    const onResetQuota = vi.fn();
    const truncatedDetail = makeDetailView(4, [
      { id: 'cr_obs_1', expiresAtMs: 1_000_000 + 86_400_000 },
    ]);

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <AccountQuotaTab
          detailView={truncatedDetail}
          windowUsageError=""
          historyAvailable={false}
          historyRefreshing={false}
          onRefreshHistory={vi.fn()}
          onResetQuota={onResetQuota}
          resetQuotaDisabled={false}
        />
      );
    });

    const tag = renderer.root.findByProps({ 'data-quota-reset-fefo-tag': 'true' });
    expect(tag.children.join('')).toContain('codex_quota.reset_card_earliest_observed_badge');
    act(() => renderer.unmount());

    const emptyDetail = makeDetailView(null, []);
    act(() => {
      renderer = create(
        <AccountQuotaTab
          detailView={emptyDetail}
          windowUsageError=""
          historyAvailable={false}
          historyRefreshing={false}
          onRefreshHistory={vi.fn()}
          onResetQuota={onResetQuota}
          hasPendingResetIntent
          resetQuotaDisabled={false}
        />
      );
    });

    const resetBtn = renderer.root.findByProps({ 'data-quota-reset-action': 'true' });
    expect(resetBtn.props.disabled).toBe(false);
    act(() => renderer.unmount());
  });
});
