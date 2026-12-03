import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type * as ReactI18next from 'react-i18next';
import type { CodexConsumableResetCredit } from '@/types';
import { CodexResetCreditModal, type CodexResetCreditModalProps } from './CodexResetCreditModal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactI18next>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => {
        if (options && typeof options === 'object') {
          const params = Object.entries(options)
            .filter(([k]) => k !== 'defaultValue')
            .map(([k, v]) => `${k}=${String(v)}`)
            .join(',');
          return params ? `${key}(${params})` : key;
        }
        return key;
      },
      i18n: { language: 'en' },
    }),
  };
});

const sampleCandidates: CodexConsumableResetCredit[] = [
  {
    id: 'cr_earliest_000001',
    resetType: 'codex_rate_limits',
    status: 'available',
    grantedAt: '2026-06-01T00:00:00Z',
    grantedAtMs: Date.parse('2026-06-01T00:00:00Z'),
    expiresAt: '2026-06-20T00:00:00Z',
    expiresAtMs: Date.parse('2026-06-20T00:00:00Z'),
    title: 'Early Credit',
    description: 'Expires sooner',
    accountId: 'acct-1',
  },
  {
    id: 'cr_later_00000002',
    resetType: 'codex_rate_limits',
    status: 'available',
    grantedAt: '2026-06-05T00:00:00Z',
    grantedAtMs: Date.parse('2026-06-05T00:00:00Z'),
    expiresAt: '2026-07-15T00:00:00Z',
    expiresAtMs: Date.parse('2026-07-15T00:00:00Z'),
    title: 'Later Credit',
    description: null,
    accountId: 'acct-1',
  },
];

const renderModal = (overrides: Partial<CodexResetCreditModalProps> = {}): ReactTestRenderer => {
  const props: CodexResetCreditModalProps = {
    open: true,
    phase: 'confirming',
    accountName: 'codex-user@example.com',
    availableCount: 2,
    candidates: sampleCandidates,
    selectedCreditId: sampleCandidates[0].id,
    redeemRequestId: 'req-uuid-1',
    isListTruncated: false,
    refreshing: false,
    notice: null,
    onSelectCredit: vi.fn(),
    onRefreshDetails: vi.fn(),
    onConfirm: vi.fn(),
    onVerifyLiveStatus: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<CodexResetCreditModal {...props} />);
  });
  return renderer;
};

describe('CodexResetCreditModal', () => {
  it('renders FEFO radiogroup with Recommended badge on earliest credit and no non-FEFO warning when earliest is selected', () => {
    const onSelectCredit = vi.fn();
    const onConfirm = vi.fn();
    const onRefreshDetails = vi.fn();
    const renderer = renderModal({ onSelectCredit, onConfirm, onRefreshDetails });

    const radiogroup = renderer.root.findByProps({ 'data-codex-reset-radiogroup': 'true' });
    expect(radiogroup.props.role).toBe('radiogroup');

    const options = renderer.root.findAll(
      (node) => typeof node.props['data-codex-reset-credit-option'] === 'string'
    );
    expect(options.map((node) => node.props['data-codex-reset-credit-option'])).toEqual([
      'cr_earliest_000001',
      'cr_later_00000002',
    ]);
    expect(options[0].props['aria-checked']).toBe(true);
    expect(options[1].props['aria-checked']).toBe(false);

    const fefoBadges = renderer.root.findAllByProps({ 'data-codex-reset-fefo-badge': 'true' });
    expect(fefoBadges).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({ 'data-codex-reset-non-fefo-warning': 'true' })
    ).toHaveLength(0);

    act(() => {
      options[1].props.onClick();
    });
    expect(onSelectCredit).toHaveBeenCalledWith('cr_later_00000002');

    const refreshButton = renderer.root.findByProps({ 'data-codex-reset-refresh': 'true' });
    act(() => {
      refreshButton.props.onClick();
    });
    expect(onRefreshDetails).toHaveBeenCalledTimes(1);

    const confirmButton = renderer.root.findByProps({ 'data-codex-reset-confirm': 'true' });
    act(() => {
      confirmButton.props.onClick();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('shows prominent Non-FEFO warning banner, truncated-list notice, and invalidated notice banners', () => {
    const renderer = renderModal({
      availableCount: 4,
      selectedCreditId: sampleCandidates[1].id,
      isListTruncated: true,
      notice: { kind: 'revalidation_invalidated', creditId: 'cr_gone_0000000009' },
    });

    expect(
      renderer.root.findAllByProps({ 'data-codex-reset-non-fefo-warning': 'true' })
    ).toHaveLength(1);
    expect(
      renderer.root.findAllByProps({ 'data-codex-reset-truncated-notice': 'true' })
    ).toHaveLength(1);
    const earliestBadge = renderer.root.findByProps({
      'data-codex-reset-earliest-observed': 'true',
    });
    expect(earliestBadge.children.join('')).toContain(
      'codex_quota.reset_card_earliest_observed_badge'
    );
    expect(
      renderer.root.findAllByProps({ 'data-codex-reset-notice': 'revalidation_invalidated' })
    ).toHaveLength(1);
  });

  it('supports keyboard ArrowDown / Home / End navigation in radiogroup', () => {
    const onSelectCredit = vi.fn();
    const renderer = renderModal({ onSelectCredit });
    const firstOption = renderer.root.findByProps({
      'data-codex-reset-credit-option': 'cr_earliest_000001',
    });

    const preventDefault = vi.fn();
    act(() => {
      firstOption.props.onKeyDown({ key: 'ArrowDown', preventDefault });
    });
    expect(preventDefault).toHaveBeenCalled();
    expect(onSelectCredit).toHaveBeenCalledWith('cr_later_00000002');
  });

  it('locks close, radios, refresh, cancel, and confirm during revalidating/consuming/reconciling phases', () => {
    for (const phase of ['revalidating', 'consuming', 'reconciling'] as const) {
      const renderer = renderModal({ phase });
      const phaseBanner = renderer.root.findByProps({ 'data-codex-reset-phase': phase });
      expect(phaseBanner).toBeTruthy();

      const options = renderer.root.findAll(
        (node) => typeof node.props['data-codex-reset-credit-option'] === 'string'
      );
      expect(options.every((node) => node.props.disabled === true)).toBe(true);

      expect(
        renderer.root.findByProps({ 'data-codex-reset-confirm': 'true' }).props.disabled
      ).toBe(true);
      expect(
        renderer.root.findByProps({ 'data-codex-reset-cancel': 'true' }).props.disabled
      ).toBe(true);
      expect(
        renderer.root.findByProps({ 'data-codex-reset-refresh': 'true' }).props.disabled
      ).toBe(true);
    }
  });

  it('renders outcome_unknown panel in unresolved_unknown/target_redeeming without retry button, and offers Retry same request only for still_available_unverified', () => {
    const onVerifyLiveStatus = vi.fn();
    const onRetrySameIntent = vi.fn();
    const onClose = vi.fn();
    const renderer = renderModal({
      phase: 'outcome_unknown',
      unknownOutcomeStatus: 'unresolved_unknown',
      unknownOutcomeTargetCreditId: 'cr_earliest_000001',
      unknownOutcomeRedeemRequestId: 'req-lost-123',
      unknownOutcomeReason: 'Gateway timeout',
      notice: { kind: 'verify_still_unknown' },
      onVerifyLiveStatus,
      onRetrySameIntent,
      onClose,
    });
    expect(
      renderer.root.findByProps({ 'data-codex-reset-unknown-panel': 'true' })
    ).toBeTruthy();
    expect(
      renderer.root.findByProps({
        'data-codex-reset-unknown-credit-id': 'cr_earliest_000001',
      })
    ).toBeTruthy();
    expect(
      renderer.root.findByProps({
        'data-codex-reset-unknown-redeem-id': 'req-lost-123',
      })
    ).toBeTruthy();
    expect(
      renderer.root.findAllByProps({ 'data-codex-reset-confirm': 'true' })
    ).toHaveLength(0);
    expect(
      renderer.root.findAllByProps({ 'data-codex-reset-retry-same': 'true' })
    ).toHaveLength(0);

    // target_redeeming also blocks retry while allowing read-only verify.
    const redeemingRenderer = renderModal({
      phase: 'outcome_unknown',
      unknownOutcomeStatus: 'target_redeeming',
      unknownOutcomeTargetCreditId: 'cr_earliest_000001',
      unknownOutcomeRedeemRequestId: 'req-lost-123',
      onVerifyLiveStatus,
      onRetrySameIntent,
      onClose,
    });
    expect(
      redeemingRenderer.root.findAllByProps({ 'data-codex-reset-retry-same': 'true' })
    ).toHaveLength(0);

    // still_available_unverified renders primary Verify live status + secondary Retry same request.
    const stillAvailableRenderer = renderModal({
      phase: 'outcome_unknown',
      unknownOutcomeStatus: 'still_available_unverified',
      unknownOutcomeTargetCreditId: 'cr_earliest_000001',
      unknownOutcomeRedeemRequestId: 'req-lost-123',
      onVerifyLiveStatus,
      onRetrySameIntent,
      onClose,
    });
    const retrySameBtn = stillAvailableRenderer.root.findByProps({
      'data-codex-reset-retry-same': 'true',
    });
    act(() => {
      retrySameBtn.props.onClick();
    });
    expect(onRetrySameIntent).toHaveBeenCalledTimes(1);
    const verifyButton = renderer.root.findByProps({ 'data-codex-reset-verify-live': 'true' });
    act(() => {
      verifyButton.props.onClick();
    });
    expect(onVerifyLiveStatus).toHaveBeenCalledTimes(1);

    const closeButton = renderer.root.findByProps({ 'data-codex-reset-unknown-close': 'true' });
    act(() => {
      closeButton.props.onClick();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('moves both focus and selection across 3 radio cards via Arrow/Home/End keyboard navigation', () => {
    const makeCard = (id: string, expiresAt: string): CodexConsumableResetCredit => ({
      id,
      resetType: 'codex_rate_limits',
      status: 'available',
      grantedAt: '2026-06-01T00:00:00Z',
      grantedAtMs: Date.parse('2026-06-01T00:00:00Z'),
      expiresAt,
      expiresAtMs: Date.parse(expiresAt),
      title: null,
      description: null,
      accountId: 'acct-1',
    });
    const cards: CodexConsumableResetCredit[] = [
      makeCard('cr_1', '2026-06-05T00:00:00Z'),
      makeCard('cr_2', '2026-06-10T00:00:00Z'),
      makeCard('cr_3', '2026-06-15T00:00:00Z'),
    ];
    const onSelectCredit = vi.fn();
    const focusSpies = new Map<string, ReturnType<typeof vi.fn>>();

    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <CodexResetCreditModal
          open
          accountName="codex.json"
          phase="confirming"
          availableCount={3}
          candidates={cards}
          selectedCreditId="cr_1"
          redeemRequestId="req-kb-1"
          isListTruncated={false}
          refreshing={false}
          notice={null}
          unknownOutcomeTargetCreditId={null}
          unknownOutcomeRedeemRequestId={null}
          unknownOutcomeReason={null}
          onSelectCredit={onSelectCredit}
          onRefreshDetails={vi.fn()}
          onConfirm={vi.fn()}
          onVerifyLiveStatus={vi.fn()}
          onClose={vi.fn()}
        />,
        {
          createNodeMock: (element) => {
            const optionId = (element.props as Record<string, unknown>)[
              'data-codex-reset-credit-option'
            ];
            if (typeof optionId === 'string') {
              const focus = vi.fn();
              focusSpies.set(optionId, focus);
              return { focus };
            }
            return {};
          },
        }
      );
    });

    const radio1 = renderer.root.findByProps({ 'data-codex-reset-credit-option': 'cr_1' });
    const radio2 = renderer.root.findByProps({ 'data-codex-reset-credit-option': 'cr_2' });

    const fireKey = (node: typeof radio1, key: string) => {
      const preventDefault = vi.fn();
      act(() => {
        node.props.onKeyDown({ key, preventDefault });
      });
      expect(preventDefault).toHaveBeenCalledTimes(1);
    };

    fireKey(radio1, 'ArrowDown');
    expect(onSelectCredit).toHaveBeenLastCalledWith('cr_2');
    expect(focusSpies.get('cr_2')).toHaveBeenCalledTimes(1);

    fireKey(radio2, 'ArrowRight');
    expect(onSelectCredit).toHaveBeenLastCalledWith('cr_3');
    expect(focusSpies.get('cr_3')).toHaveBeenCalledTimes(1);

    fireKey(radio1, 'ArrowUp');
    expect(onSelectCredit).toHaveBeenLastCalledWith('cr_3');
    expect(focusSpies.get('cr_3')).toHaveBeenCalledTimes(2);

    fireKey(radio2, 'Home');
    expect(onSelectCredit).toHaveBeenLastCalledWith('cr_1');
    expect(focusSpies.get('cr_1')).toHaveBeenCalledTimes(1);

    fireKey(radio1, 'End');
    expect(onSelectCredit).toHaveBeenLastCalledWith('cr_3');
    expect(focusSpies.get('cr_3')).toHaveBeenCalledTimes(3);
  });

  it('disables Confirm when selectedCreditId is null after preferred or revalidated credit vanishes', () => {
    const renderer = renderModal({
      selectedCreditId: null,
      notice: { kind: 'revalidation_invalidated', creditId: 'cr_gone' },
    });
    const confirmButton = renderer.root.findByProps({ 'data-codex-reset-confirm': 'true' });
    expect(confirmButton.props.disabled).toBe(true);
    const radios = renderer.root.findAllByProps({ role: 'radio' });
    expect(radios.every((radio) => radio.props['aria-checked'] === false)).toBe(true);
  });
});
