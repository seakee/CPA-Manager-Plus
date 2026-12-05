import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeResetStatus } from '@/types/quota';
import { ClaudeQuotaReset, ClaudeResetSummary } from './ClaudeQuotaReset';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  redeem: vi.fn(),
  pending: null as null | { grantId: string; requestId: string; phase: 'claim' | 'sync' },
}));
vi.mock('@/services/api/claudeQuotaReset', () => ({
  readClaudeResetStatus: mocks.read,
  getClaudeResetSession: () => ({
    redeem: mocks.redeem,
    get pending() {
      return mocks.pending;
    },
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      `${key}${options ? JSON.stringify(options) : ''}`,
    i18n: { language: 'zh-CN' },
  }),
}));
vi.mock('@/components/ui/Modal', () => ({
  Modal: (props: { open: boolean; children: React.ReactNode; footer: React.ReactNode }) =>
    props.open ? (
      <div role="dialog">
        {props.children}
        {props.footer}
      </div>
    ) : null,
}));
const status: ClaudeResetStatus = {
  eligible: true,
  atLimit: true,
  nextGrantId: 'winter',
  cooldownUntil: null,
  grants: [
    {
      id: 'winter',
      label: 'Winter',
      resetsTotal: 3,
      resetsLeft: 2,
      startsAt: null,
      endsAt: '2030-01-01T00:00:00Z',
      usableNow: true,
      paused: false,
      useRequiresLimit: true,
      clears: ['seven_day'],
      percentUsed: {},
      givesBackWeekly: false,
      resetType: 'weekly',
    },
  ],
};
const props = () => ({
  file: { name: 'claude.json', type: 'claude', authIndex: 'claude-1' },
  resetStatus: status,
  connectionKey: 'non-secret-fingerprint',
  requestScope: { apiBase: 'https://manager.test', managementKey: 'test-key' },
  onQuotaChanged: vi.fn(),
});
const button = (renderer: ReactTestRenderer, name: string) =>
  renderer.root.findByProps({ 'data-claude-reset-action': name });
let renderer: ReactTestRenderer;
const mount = async (overrides = {}) => {
  await act(async () => {
    renderer = create(<ClaudeQuotaReset {...props()} {...overrides} />);
  });
  return renderer;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pending = null;
  mocks.read.mockResolvedValue(status);
  mocks.redeem.mockResolvedValue('reset');
});

describe('Claude quota reset controls', () => {
  it('can render only the action in the shared reset-records header without another count summary', async () => {
    await mount({ hideSummary: true, actionClassName: 'shared-reset-action' });
    expect(renderer.root.findAllByProps({ 'data-claude-reset-summary': 'true' })).toHaveLength(0);
    expect(button(renderer, 'open').props.className).toBe('shared-reset-action');
    expect(button(renderer, 'open').props['data-quota-reset-action']).toBe('true');
    act(() => renderer.unmount());
  });

  it('shows the actual remaining count and no invented zero for unknown evidence', async () => {
    await mount();
    expect(JSON.stringify(renderer.toJSON())).toContain('2');
    await act(async () => {
      renderer.update(<ClaudeResetSummary resetStatus={null} />);
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('—');
    act(() => renderer.unmount());
  });

  it('reads live entitlements and requires explicit confirmation before mutation', async () => {
    const onQuotaChanged = vi.fn();
    await mount({ onQuotaChanged });
    await act(async () => button(renderer, 'open').props.onClick());
    expect(mocks.read).toHaveBeenCalledTimes(1);
    expect(mocks.redeem).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ type: 'radio' })).toHaveLength(1);
    await act(async () => button(renderer, 'confirm').props.onClick());
    expect(mocks.redeem).toHaveBeenCalledWith(
      expect.objectContaining({ grantId: 'winter', authIndex: 'claude-1', expectedRemaining: 2 })
    );
    expect(onQuotaChanged).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });

  it('disables confirmation for known zero grants', async () => {
    mocks.read.mockResolvedValue({ ...status, grants: [] });
    await mount();
    await act(async () => button(renderer, 'open').props.onClick());
    expect(button(renderer, 'confirm').props.disabled).toBe(true);
    expect(mocks.redeem).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it('shows read errors and does not permit confirmation based on cached evidence', async () => {
    mocks.read.mockRejectedValueOnce(new Error('read_error'));
    await mount();
    await act(async () => button(renderer, 'open').props.onClick());
    expect(JSON.stringify(renderer.toJSON())).toContain('claude_reset.read_error');
    expect(button(renderer, 'confirm').props.disabled).toBe(true);
    expect(mocks.redeem).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it('preserves an unknown outcome and exposes only the same-grant retry', async () => {
    mocks.redeem.mockImplementationOnce(async () => {
      mocks.pending = { grantId: 'winter', requestId: 'original-request-id', phase: 'claim' };
      throw new Error('unknown');
    });
    await mount();
    await act(async () => button(renderer, 'open').props.onClick());
    await act(async () => button(renderer, 'confirm').props.onClick());
    expect(JSON.stringify(renderer.toJSON())).toContain('claude_reset.unknown');
    expect(JSON.stringify(button(renderer, 'confirm').props.children)).toContain(
      'claude_reset.retry'
    );
    act(() => renderer.unmount());
  });

  it('binds a retry confirmation to its original request ID', async () => {
    mocks.pending = { grantId: 'winter', requestId: 'original-request-id', phase: 'claim' };
    await mount();
    await act(async () => button(renderer, 'open').props.onClick());
    expect(mocks.read).not.toHaveBeenCalled();
    await act(async () => button(renderer, 'confirm').props.onClick());
    expect(mocks.redeem).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRequestId: 'original-request-id' })
    );
    act(() => renderer.unmount());
  });

  it('offers sync-only recovery after an already consumed grant', async () => {
    mocks.pending = { grantId: 'winter', requestId: 'completed-request-id', phase: 'sync' };
    await mount();
    await act(async () => button(renderer, 'open').props.onClick());
    expect(JSON.stringify(renderer.toJSON())).toContain('claude_reset.sync_pending');
    expect(JSON.stringify(button(renderer, 'confirm').props.children)).toContain(
      'claude_reset.sync_retry'
    );
    await act(async () => button(renderer, 'confirm').props.onClick());
    expect(mocks.redeem).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRequestId: 'completed-request-id' })
    );
    act(() => renderer.unmount());
  });

  it('does not carry a live reset count into another account with missing cached evidence', async () => {
    const initial = { ...props(), resetStatus: undefined };
    await act(async () => {
      renderer = create(<ClaudeQuotaReset {...initial} />);
    });
    await act(async () => button(renderer, 'open').props.onClick());
    expect(renderer.root.findByProps({ 'data-claude-reset-count': 'true' }).children).toEqual([
      '2',
    ]);
    await act(async () =>
      renderer.update(<ClaudeQuotaReset {...initial} connectionKey="another-connection" />)
    );
    expect(renderer.root.findByProps({ 'data-claude-reset-count': 'true' }).children).toEqual([
      '—',
    ]);
    act(() => renderer.unmount());
  });

  it('releases the loading dialog when the connection is disabled during a read', async () => {
    let resolveRead!: (value: ClaudeResetStatus) => void;
    mocks.read.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRead = resolve;
      })
    );
    const initial = props();
    await act(async () => {
      renderer = create(<ClaudeQuotaReset {...initial} />);
    });
    act(() => {
      void button(renderer, 'open').props.onClick();
    });
    await act(async () => renderer.update(<ClaudeQuotaReset {...initial} disabled />));
    await act(async () => resolveRead(status));
    await act(async () => renderer.update(<ClaudeQuotaReset {...initial} />));
    expect(button(renderer, 'confirm').props.loading).toBe(false);
    expect(button(renderer, 'confirm').props.disabled).toBe(true);
    expect(mocks.redeem).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });

  it('does not submit a confirmation after the component is disabled', async () => {
    const initial = props();
    await act(async () => {
      renderer = create(<ClaudeQuotaReset {...initial} />);
    });
    await act(async () => button(renderer, 'open').props.onClick());
    await act(async () => renderer.update(<ClaudeQuotaReset {...initial} disabled />));
    expect(button(renderer, 'confirm').props.disabled).toBe(true);
    await act(async () => button(renderer, 'confirm').props.onClick());
    expect(mocks.redeem).not.toHaveBeenCalled();
    act(() => renderer.unmount());
  });
});
