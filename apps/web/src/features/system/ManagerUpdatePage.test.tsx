import axios, { type AxiosResponse } from 'axios';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { Select } from '@/components/ui/Select';
import { ManagerUpdatePage } from './ManagerUpdatePage';
import type * as ManagerUpdateApiModule from './managerUpdateApi';
import {
  ManagerSelfUpdateError,
  type ReleaseInfo,
  type SelfUpdateStatus,
  type SlotActionAccepted,
  type SlotActivateAccepted,
  type UpdateStatus,
} from './managerUpdateApi';
import { isSafeGuideUrl } from './updateErrorClassifier';
import type { CPAUpdateFlow } from './useCPAUpdateFlow';
import { useHeaderRefresh } from '@/hooks/useHeaderRefresh';
import enLocale from '@/i18n/locales/en.json';
import zhCNLocale from '@/i18n/locales/zh-CN.json';
import zhTWLocale from '@/i18n/locales/zh-TW.json';
import ruLocale from '@/i18n/locales/ru.json';

const mocks = vi.hoisted(() => ({
  updates: {
    status: null as UpdateStatus | null,
    available: true,
    busy: false,
    error: false,
    errorCode: null as string | null,
    connection: { base: 'https://manager.test', key: 'test-key' } as {
      base: string;
      key: string;
    } | null,
    refresh: vi.fn(),
    check: vi.fn(),
    setChannel: vi.fn(),
  },
  copy: vi.fn(),
  cpa: {} as CPAUpdateFlow,
  prepareSlot: vi.fn<(...args: unknown[]) => Promise<SelfUpdateStatus>>(),
  uploadSlot: vi.fn<(...args: unknown[]) => Promise<SelfUpdateStatus>>(),
  deleteStagedSlot: vi.fn<(...args: unknown[]) => Promise<SelfUpdateStatus>>(),
  activateSlot: vi.fn<(...args: unknown[]) => Promise<SlotActivateAccepted>>(),
  rollbackSlot: vi.fn<(...args: unknown[]) => Promise<SlotActionAccepted>>(),
  fetchStatus: vi.fn<(...args: unknown[]) => Promise<UpdateStatus>>(),
  createAttemptId: vi.fn<() => string>(),
}));
vi.mock('./ManagerUpdates', () => ({ useManagerUpdates: () => mocks.updates }));
vi.mock('./useCPAUpdateFlow', () => ({ useCPAUpdateFlow: () => mocks.cpa }));
vi.mock('@/hooks/useHeaderRefresh', () => ({ useHeaderRefresh: vi.fn() }));
vi.mock('@/utils/clipboard', () => ({ copyToClipboard: mocks.copy }));
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({
    open,
    title,
    children,
    footer,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
    footer: ReactNode;
  }) =>
    open ? (
      <div role="dialog">
        <h2>{title}</h2>
        {children}
        {footer}
      </div>
    ) : null,
}));
vi.mock('@/components/ui/Drawer', () => ({
  Drawer: ({
    open,
    title,
    children,
    footer,
  }: {
    open: boolean;
    title: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
  }) =>
    open ? (
      <div data-testid="manager-update-drawer">
        <div>{title}</div>
        <div>{children}</div>
        {footer}
      </div>
    ) : null,
}));
vi.mock('./managerUpdateApi', async (importOriginal) => {
  const actual = await importOriginal<typeof ManagerUpdateApiModule>();
  return {
    ...actual,
    createSlotAttemptId: () =>
      mocks.createAttemptId.getMockImplementation()
        ? mocks.createAttemptId()
        : actual.createSlotAttemptId(),
    prepareManagerSlot: (...args: unknown[]) => mocks.prepareSlot(...args),
    uploadManagerSlot: (...args: unknown[]) => mocks.uploadSlot(...args),
    deleteManagerStagedSlot: (...args: unknown[]) => mocks.deleteStagedSlot(...args),
    activateManagerSlot: (...args: unknown[]) => mocks.activateSlot(...args),
    rollbackManagerSlot: (...args: unknown[]) => mocks.rollbackSlot(...args),
    fetchManagerUpdateStatus: (...args: unknown[]) => mocks.fetchStatus(...args),
  };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      if (values?.version) return key + ':' + values.version;
      if (values?.image) return key + ':' + values.image;
      if (values?.seconds !== undefined) return key + ':' + values.seconds;
      if (values?.count !== undefined) return key + ':' + values.count;
      return key;
    },
    i18n: { language: 'en' },
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | undefined;
const headingFocusMock = vi.fn();
const SLIM_DIGEST = 'sha256:' + '1'.repeat(64);
const FULL_DIGEST = 'sha256:' + '2'.repeat(64);
const release = (version = 'v2.0.0-beta.2'): ReleaseInfo => {
  const versionTag = version.replace(/^v/, '');
  const stage = version.includes('-beta.')
    ? 'beta'
    : version.includes('-rc.')
      ? 'rc'
      : 'stable';
  return {
    schema_version: 2,
    release: { version, stage, source_commit: 'a'.repeat(40) },
    content: { summary: { en: 'A concise release summary.', zh: '更新摘要。' }, notes: {} },
    update: {
      breaking: false,
      migration_required: false,
      minimum_direct_upgrade_version: null,
      upgrade_guide_url:
        'https://github.com/cpamp-hq/cpamp/blob/' +
        version +
        '/docs/release-notes/' +
        version +
        '-en.md',
    },
    distribution: {
      docker: {
        version_tag: versionTag,
        images: [
          {
            role: 'slim',
            name: 'seakee/cpamp',
            tag: versionTag,
            digest: SLIM_DIGEST,
            platforms: ['linux/amd64'],
          },
          {
            role: 'full',
            name: 'seakee/cpamp',
            tag: versionTag + '-full',
            digest: FULL_DIGEST,
            platforms: ['linux/amd64'],
          },
          {
            role: 'slim',
            name: 'ghcr.io/cpamp-hq/cpamp',
            tag: versionTag,
            digest: SLIM_DIGEST,
            platforms: ['linux/amd64'],
          },
          {
            role: 'full',
            name: 'ghcr.io/cpamp-hq/cpamp',
            tag: versionTag + '-full',
            digest: FULL_DIGEST,
            platforms: ['linux/amd64'],
          },
        ],
      },
      native: { assets: ['cpamp-native-v2_' + version + '_linux_amd64.tar.gz'] },
      slot: {
        assets: [
          {
            name: 'cpamp-slot_' + version + '_linux_amd64.tar.gz',
            platform: 'linux/amd64',
            sha256: 'sha256:' + 'c'.repeat(64),
            size: 1024 * 1024,
            min_base_epoch: 1,
            schema_generation: 1,
          },
        ],
      },
    },
    compatibility: { minimum_cpa_version: null },
  };
};
beforeEach(() => {
  mocks.updates.status = {
    current_version: 'v2.0.0-beta.1',
    source_commit: 'b'.repeat(40),
    deployment_variant: 'docker-full',
    state: 'update_available',
    channel: 'beta',
    channel_preference: 'auto',
    automatic: true,
    stale: false,
    last_success_at: '2026-11-25T08:00:00Z',
    upgrade_action: 'direct',
    target: release(),
  };
  mocks.updates.available = true;
  mocks.updates.connection = { base: 'https://manager.test', key: 'test-key' };
  mocks.updates.error = false;
  mocks.updates.errorCode = null;
  mocks.updates.busy = false;
  mocks.updates.refresh = vi.fn().mockResolvedValue(undefined);
  mocks.copy.mockResolvedValue(true);
  mocks.cpa = {
    status: null,
    statusError: false,
    intent: null,
    recoveryRecord: null,
    stage: 'idle',
    recoveredSession: false,
    prepareProgress: null,
    initialized: true,
    busy: false,
    storageError: null,
    available: false,
    scope: 'test-cpa-scope',
    unresolved: false,
    canCheck: false,
    canPrepare: false,
    canActivate: false,
    canRetry: false,
    refresh: vi.fn().mockResolvedValue(undefined),
    check: vi.fn().mockResolvedValue(undefined),
    prepare: vi.fn().mockResolvedValue(undefined),
    prepareUpload: vi.fn().mockResolvedValue(undefined),
    activate: vi.fn().mockResolvedValue(undefined),
    retry: vi.fn().mockResolvedValue(undefined),
    forget: vi.fn(),
    adoptBaseline: vi.fn().mockResolvedValue(undefined),
  };
  mocks.prepareSlot.mockReset();
  mocks.uploadSlot.mockReset();
  mocks.deleteStagedSlot.mockReset();
  mocks.activateSlot.mockReset();
  mocks.rollbackSlot.mockReset();
  mocks.fetchStatus.mockReset();
  mocks.createAttemptId.mockReset();
  mocks.updates.check.mockReset();
  mocks.updates.setChannel.mockReset();
  mocks.copy.mockReset();
  mocks.copy.mockResolvedValue(true);
  mocks.updates.refresh.mockResolvedValue(undefined);
  mocks.updates.check.mockResolvedValue(undefined);
  mocks.updates.setChannel.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => {
    renderer?.unmount();
  });
  renderer = undefined;
});

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');
const button = (key: string) =>
  renderer!.root.find((node) => node.type === 'button' && text(node).includes(key));
const drawer = () => renderer!.root.findByProps({ 'data-testid': 'manager-update-drawer' });
async function renderPage(panelVersion?: string) {
  await act(async () => {
    const page = (
      <MemoryRouter initialEntries={['/system/updates']}>
        <ManagerUpdatePage panelVersion={panelVersion} />
      </MemoryRouter>
    );
    if (renderer) renderer.update(page);
    else
      renderer = create(page, {
        createNodeMock: (element) => {
          if (
            element.type === 'h2' &&
            typeof element.props === 'object' &&
            element.props !== null &&
            'id' in element.props &&
            element.props.id === 'cpamp-update-title'
          ) {
            return { focus: headingFocusMock };
          }
          return { focus: vi.fn() };
        },
      });
  });
}

describe('ManagerUpdatePage', () => {
  it('renders pure global PageControlBar, symmetrical autonomous CPAMP/CPA card controls, and read-only header refresh', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.cpa.available = true;
    mocks.cpa.initialized = true;
    mocks.cpa.canCheck = true;
    mocks.cpa.status = {
      mode: 'embedded',
      state: 'up_to_date',
      current_version: '7.1.0',
      last_success_at: '2026-11-25T09:00:00Z',
      stale: false,
      prepare_supported: false,
      activate_supported: false,
      actionable: false,
    };
    await renderPage();
    expect(renderer!.root.findAllByType('nav')).toHaveLength(0);
    expect(renderer!.root.findAllByType('h1')).toHaveLength(0);
    const firstHeading = renderer!.root.findByProps({ id: 'cpamp-update-title' });
    expect(firstHeading.type).toBe('h2');
    expect(firstHeading.props.tabIndex).toBe(-1);
    expect(headingFocusMock).toHaveBeenCalledWith({ preventScroll: true });

    const pageHeader = renderer!.root.findByType('header');
    const headerText = text(pageHeader);
    expect(headerText).toContain('manager_updates.control_summary_updates_available:1');
    expect(headerText).not.toContain('v2.0.0-beta.1');
    expect(headerText).not.toContain('7.1.0');
    const headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-info');
    expect(headerText).toContain('manager_updates.last_checked');
    expect(headerText).not.toContain('manager_updates.not_checked');
    expect(headerText).not.toContain('manager_updates.open_offline_install');
    expect(headerText).not.toContain('manager_updates.open_settings');
    const headerButtons = pageHeader.findAllByType('button');
    expect(headerButtons).toHaveLength(1);
    expect(text(headerButtons[0])).toContain('manager_updates.check_all_now');
    expect(headerButtons[0].props.className).toContain('btn-secondary');

    const cpampSection = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const cpaSection = renderer!.root.findByProps({ 'aria-labelledby': 'cpa-update-title' });
    expect(cpampSection).toBeDefined();
    expect(cpaSection).toBeDefined();

    // Single-authority check: neither card renders duplicate check buttons or duplicate timestamps.
    expect(text(cpampSection)).not.toContain('manager_updates.last_checked');
    expect(text(cpaSection)).not.toContain('manager_updates.last_checked');
    expect(
      cpampSection.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.check_cpamp')
      )
    ).toHaveLength(0);
    expect(
      cpaSection.findAll(
        (node) => node.type === 'button' && text(node).includes('cpa_updates.check')
      )
    ).toHaveLength(0);
    expect(
      cpampSection.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.open_offline_install')
      )
    ).toHaveLength(1);
    expect(
      cpampSection.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.open_settings')
      )
    ).toHaveLength(1);

    // Top PageControlBar check button checks both CPAMP and managed CPA in parallel.
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).toHaveBeenCalledTimes(1);
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);
    // Global header refresh only triggers read-only status refresh on both.
    const handler = vi.mocked(useHeaderRefresh).mock.lastCall?.[0];
    await act(async () => {
      await handler?.();
    });
    expect(mocks.updates.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.cpa.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.updates.check).toHaveBeenCalledTimes(1);
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);
  });

  it('keeps release instructions and settings inside the WorkspaceDrawer until requested, then supports Docker and Native deployments', async () => {
    await renderPage();
    expect(renderer!.root.findAllByProps({ 'data-testid': 'manager-update-drawer' })).toHaveLength(
      0
    );
    expect(text(renderer!.root)).toContain('v2.0.0-beta.2');

    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    expect(drawer()).toBeDefined();
    expect(text(renderer!.root.findByType('code'))).toBe(
      `seakee/cpamp:2.0.0-beta.2-full@${FULL_DIGEST}`
    );
    expect(text(renderer!.root)).not.toContain('cpamp:v2.0.0-beta.2');
    await act(async () => {
      renderer!.root.findByProps({ id: 'manager-deployment-native' }).props.onClick({});
    });
    expect(renderer!.root.findAllByType('code')).toHaveLength(0);
    const download = renderer!.root.find(
      (node) => node.type === 'a' && text(node).includes('manager_updates.native_download')
    );
    expect(download.props.href).toBe(
      'https://github.com/cpamp-hq/cpamp/releases/tag/v2.0.0-beta.2'
    );
  });

  it.each([true, false])(
    'copies the exact pinned image inside the release drawer and reports clipboard success=%s',
    async (success) => {
      mocks.copy.mockResolvedValue(success);
      await renderPage();
      await act(async () => {
        button('manager_updates.open_release_drawer').props.onClick();
      });
      await act(async () => {
        button('manager_updates.copy_image').props.onClick();
      });
      expect(mocks.copy).toHaveBeenCalledWith(
        `seakee/cpamp:2.0.0-beta.2-full@${FULL_DIGEST}`
      );
      expect(text(renderer!.root.findByProps({ role: 'status' }))).toBe(
        success ? 'manager_updates.copied' : 'manager_updates.copy_failed'
      );
    }
  );

  it.each(['server_action', 'migration', 'breaking'] as const)(
    'keeps migration guidance visible and withholds direct deployment steps for %s',
    async (reason) => {
      const status = mocks.updates.status!;
      if (reason === 'server_action') status.upgrade_action = 'migration_guide';
      if (reason === 'migration') status.target!.update.migration_required = true;
      if (reason === 'breaking') status.target!.update.breaking = true;
      status.target!.compatibility.minimum_cpa_version = 'v7.2.0';
      await renderPage();
      expect(text(renderer!.root.findByProps({ role: 'note' }))).toContain(
        'manager_updates.migration'
      );
      expect(text(renderer!.root.findByProps({ role: 'note' }))).toContain('v7.2.0');
      expect(renderer!.root.findAllByType('code')).toHaveLength(0);
      const guide = renderer!.root.find(
        (node) => node.type === 'a' && text(node).includes('manager_updates.migration_guide')
      );
      expect(guide.props.href).toBe(status.target!.update.upgrade_guide_url);
    }
  );

  it.each(['error', 'last_error', 'stale'] as const)(
    'does not show an up-to-date result when %s is present',
    async (failure) => {
      const status = mocks.updates.status!;
      status.state = 'up_to_date';
      status.target = undefined;
      if (failure === 'error') mocks.updates.error = true;
      if (failure === 'last_error') status.last_error = 'offline';
      if (failure === 'stale') status.stale = true;
      await renderPage();
      const content = text(renderer!.root);
      expect(content).toContain(
        failure === 'stale' ? 'manager_updates.stale' : 'manager_updates.failed'
      );
    }
  );

  it('labels retained release details as cached after an unsuccessful check', async () => {
    mocks.updates.error = true;
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.cached_release');
    expect(text(renderer!.root)).not.toContain('manager_updates.new_release');
    expect(text(renderer!.root)).toContain('manager_updates.failed');
  });

  it('checks manually and changes channel inside the settings drawer through the shared provider', async () => {
    await renderPage();
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).toHaveBeenCalledTimes(1);

    await act(async () => {
      button('manager_updates.open_settings').props.onClick();
    });
    await act(async () => {
      renderer!.root.findByType(Select).props.onChange('beta');
    });
    expect(mocks.updates.setChannel).toHaveBeenCalledWith('beta');

    mocks.updates.busy = true;
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(renderer!.root.findByType(Select).props.disabled).toBe(true);
  });

  it('updates release commands cleanly when the channel target changes', async () => {
    await renderPage();
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    expect(text(renderer!.root.findByType('code'))).toBe(
      `seakee/cpamp:2.0.0-beta.2-full@${FULL_DIGEST}`
    );
    mocks.updates.status = { ...mocks.updates.status!, target: release('v2.0.0-beta.3') };
    await renderPage();
    expect(text(renderer!.root.findByType('code'))).toBe(
      `seakee/cpamp:2.0.0-beta.3-full@${FULL_DIGEST}`
    );
  });

  it('offers a manual check without claiming a successful check for an unpopulated channel', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'never_checked',
      target: undefined,
      last_success_at: '0001-01-01T00:00:00Z',
    };
    await renderPage();
    const cpampSection = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const pageHeader = renderer!.root.findByType('header');
    expect(text(pageHeader)).toContain('manager_updates.not_checked_short');
    expect(text(cpampSection)).toContain('manager_updates.footer_status_unsupported');
    expect(text(cpampSection)).toContain('manager_updates.not_checked');
    expect(
      cpampSection.findAll(
        (node) =>
          typeof node.props?.className === 'string' && node.props.className.includes('plaqueInset')
      )
    ).toHaveLength(0);
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);

    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    const selfUpdateSection = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    expect(text(selfUpdateSection)).toContain('manager_updates.not_checked');
  });

  it('withholds execution guidance and direct steps for stale direct release', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      stale: true,
      upgrade_action: 'direct',
      target: release('v2.0.0-beta.2'),
    };
    await renderPage();
    const content = text(renderer!.root);
    expect(content).toContain('v2.0.0-beta.2');
    expect(content).toContain('A concise release summary.');
    expect(content).toContain('manager_updates.stale');
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    const drawerContent = text(drawer());
    expect(drawerContent).toContain('manager_updates.release_notes');
    expect(drawerContent).not.toContain('manager_updates.copy_image');
    expect(renderer!.root.findAllByType('code')).toHaveLength(0);
  });

  it('withholds migration CTA and execution guidance for failed migration release', async () => {
    const target = release('v2.0.0-beta.2');
    target.update.migration_required = true;
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      last_error: 'fetch failed',
      upgrade_action: 'migration_guide',
      target,
    };
    await renderPage();
    const content = text(renderer!.root);
    expect(content).toContain('v2.0.0-beta.2');
    expect(content).toContain('A concise release summary.');
    expect(content).toContain('manager_updates.failed');
    expect(content).not.toContain('manager_updates.migration_guide');
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    const drawerContent = text(drawer());
    expect(drawerContent).toContain('manager_updates.release_notes');
    expect(drawerContent).not.toContain('manager_updates.migration_guide');
  });

  it('displays no_candidate message without release details or upgrade action', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'no_candidate',
      target: undefined,
      stale: false,
    };
    await renderPage();
    const content = text(renderer!.root);
    expect(content).toContain('manager_updates.no_candidate');
    expect(content).not.toContain('manager_updates.migration_guide');
    expect(content).not.toContain('manager_updates.release_notes');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
    expect(content).toContain('v2.0.0-beta.1');
  });

  it('classifies HTTP 404 / index_not_found cleanly without blaming network and offers offline package drawer', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'never_checked',
      target: undefined,
      stale: true,
      last_success_at: '0001-01-01T00:00:00Z',
      last_error: 'update source returned HTTP 404',
      last_error_code: 'index_not_found',
    };
    await renderPage();
    const cpampCard = () =>
      renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const pageHeader = renderer!.root.findByType('header');
    const headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).not.toContain('is-warning');
    expect(headerDot.props.className).toContain('is-success');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_all_normal');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_check_attention');

    const content = text(cpampCard());
    expect(content).toContain('manager_updates.badge_latest');
    expect(content).toContain('manager_updates.plaque_channel_no_newer');
    expect(content).not.toContain('manager_updates.badge_channel_unpublished');
    expect(content).not.toContain('manager_updates.badge_attention');
    expect(content).not.toContain('manager_updates.not_checked');
    expect(content).not.toContain('manager_updates.check_failed_index_not_found_title');
    expect(content).not.toContain('update source returned HTTP 404');
    expect(content).not.toContain('manager_updates.check_failed_network_hint');
    expect(content).not.toContain('manager_updates.failed');
    expect(
      cpampCard().findAll(
        (node) =>
          typeof node.props?.className === 'string' &&
          node.props.className.includes('plaqueInset')
      )
    ).toHaveLength(0);
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    const indexMissingCard = text(cpampCard());
    expect(indexMissingCard).toContain('manager_updates.badge_latest');
    expect(indexMissingCard).toContain('manager_updates.plaque_channel_no_newer');
    expect(
      renderer!.root.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.open_offline_install')
      )
    ).toHaveLength(1);

    mocks.updates.status = {
      ...mocks.updates.status!,
      last_error: 'unexpected custom failure',
      last_error_code: undefined,
    };
    await renderPage();
    const unknownContent = text(cpampCard());
    expect(unknownContent).toContain('unexpected custom failure');
    expect(unknownContent).toContain('manager_updates.badge_attention');

    mocks.updates.status = {
      ...mocks.updates.status!,
      last_error: undefined,
      last_error_code: undefined,
      stale: false,
    };
    await renderPage();
    const neverCheckedContent = text(cpampCard());
    expect(neverCheckedContent).toContain('manager_updates.not_checked');
    expect(neverCheckedContent).not.toContain('manager_updates.up_to_date');
  });
  it('explains unknown running version cleanly without blaming network or stale warning when backend reports unknown running version', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'dev',
      state: 'unknown_version',
      stale: true,
      target: undefined,
      last_success_at: '0001-01-01T00:00:00Z',
      last_error: 'unknown running version',
    };
    await renderPage();
    const content = text(renderer!.root);
    expect(content).toContain('manager_updates.badge_dev');
    expect(content).toContain('manager_updates.unknown_version_hint');
    expect(content).not.toContain('manager_updates.stale');
    expect(content).not.toContain('manager_updates.badge_attention');
    expect(content).not.toContain('manager_updates.control_summary_check_attention');
    expect(content).not.toContain('manager_updates.check_failed_no_cache');
    expect(content).not.toContain('manager_updates.check_failed_network_hint');
  });
  it('shows loading and then an unavailable state without actionable update controls', async () => {
    mocks.updates.status = null;
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.loading');
    mocks.updates.available = false;
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.unavailable');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(renderer!.root.findAllByType('code')).toHaveLength(0);
  });

  it('generates editable Docker Compose and Docker CLI commands in the release drawer and resets copy status timer', async () => {
    vi.useFakeTimers();
    try {
      await renderPage();
      await act(async () => {
        button('manager_updates.open_release_drawer').props.onClick();
      });
      expect(text(renderer!.root)).toContain(
        'docker compose pull cpamp && docker compose up -d cpamp'
      );
      const targetInput = renderer!.root.findByProps({ id: 'manager-docker-target' });
      await act(async () => {
        targetInput.props.onChange({ target: { value: 'cpamp-prod' } });
      });
      expect(text(renderer!.root)).toContain(
        'docker compose pull cpamp-prod && docker compose up -d cpamp-prod'
      );
      await act(async () => {
        button('manager_updates.copy_command').props.onClick();
      });
      expect(mocks.copy).toHaveBeenCalledWith(
        'docker compose pull cpamp-prod && docker compose up -d cpamp-prod'
      );
      expect(text(renderer!.root.findByProps({ role: 'status' }))).toBe('manager_updates.copied');
      await act(async () => {
        vi.advanceTimersByTime(1800);
      });
      expect(renderer!.root.findAllByProps({ role: 'status' })).toHaveLength(0);
      await act(async () => {
        renderer!.root.findByProps({ id: 'manager-docker-mode-run' }).props.onClick({});
      });
      expect(text(renderer!.root)).toContain(
        `docker pull seakee/cpamp:2.0.0-beta.2-full@${FULL_DIGEST}`
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('switches Docker variants (full vs slim) and registries (Docker Hub vs GHCR)', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      deployment_variant: 'docker-slim',
    };
    await renderPage();
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    // docker-slim defaults to slim on Docker Hub.
    expect(text(renderer!.root.findByType('code'))).toBe(
      `seakee/cpamp:2.0.0-beta.2@${SLIM_DIGEST}`
    );
    // Switch to GHCR slim.
    await act(async () => {
      renderer!.root.findByProps({ id: 'manager-docker-registry-ghcr' }).props.onClick({});
    });
    expect(text(renderer!.root.findByType('code'))).toBe(
      `ghcr.io/cpamp-hq/cpamp:2.0.0-beta.2@${SLIM_DIGEST}`
    );
    // Switch to full on GHCR and check docker pull command.
    await act(async () => {
      renderer!.root.findByProps({ id: 'manager-docker-variant-full' }).props.onClick({});
      renderer!.root.findByProps({ id: 'manager-docker-mode-run' }).props.onClick({});
    });
    expect(text(renderer!.root.findByType('code'))).toBe(
      `ghcr.io/cpamp-hq/cpamp:2.0.0-beta.2-full@${FULL_DIGEST}`
    );
    expect(text(renderer!.root)).toContain(
      `docker pull ghcr.io/cpamp-hq/cpamp:2.0.0-beta.2-full@${FULL_DIGEST}`
    );
    expect(text(renderer!.root)).not.toContain('cpamp:v2.0.0-beta.2');
  });

  it('defaults to native tab and renders v2 systemd bin/share upgrade steps when deployment_variant is native', async () => {
    const target = release('v2.0.0-beta.2');
    target.content.notes = { en: 'Fixes gateway routing.' };
    target.distribution.native.assets = [
      'cpamp-native-v2_v2.0.0-beta.2_linux_amd64.tar.gz',
      'cpamp-native-v2_v2.0.0-beta.2_linux_arm64.tar.gz',
    ];
    mocks.updates.status = {
      ...mocks.updates.status!,
      deployment_variant: 'native',
      target,
    };
    await renderPage();
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    expect(text(drawer())).toContain('Fixes gateway routing.');
    const assetSelect = renderer!.root.findByProps({ id: 'manager-native-asset' });
    await act(async () => {
      assetSelect.props.onChange('cpamp-native-v2_v2.0.0-beta.2_linux_arm64.tar.gz');
    });
    const directLink = renderer!.root.find(
      (node) =>
        node.type === 'a' &&
        typeof node.props.href === 'string' &&
        node.props.href.includes(
          'releases/download/v2.0.0-beta.2/cpamp-native-v2_v2.0.0-beta.2_linux_arm64.tar.gz'
        )
    );
    expect(directLink).toBeDefined();
    const content = text(renderer!.root);
    expect(content).toContain(
      'curl -fLO https://github.com/cpamp-hq/cpamp/releases/download/v2.0.0-beta.2/cpamp-native-v2_v2.0.0-beta.2_linux_arm64.tar.gz && tar -xzf cpamp-native-v2_v2.0.0-beta.2_linux_arm64.tar.gz && sudo ./cpamp-native-v2_v2.0.0-beta.2_linux_arm64/cpampctl upgrade --home /opt/cpamp'
    );
    expect(content).not.toContain('systemctl start');
    expect(content).not.toContain('install-cpamp.sh');
  });

  it('shows badge_ahead pill instead of badge_pending when ahead_of_channel', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'ahead_of_channel',
      target: undefined,
    };
    await renderPage();
    const cpampCard = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const content = text(cpampCard);
    expect(content).toContain('manager_updates.badge_ahead');
    expect(content).not.toContain('manager_updates.badge_pending');
  });

  it('passes pinned image to docker_compose_hint and quotes special characters via sanitizeShellArg', async () => {
    const target = release('v2.0.0-beta.2');
    target.distribution.docker.images = [
      {
        role: 'full',
        name: "seakee/cpamp$(id)'test",
        tag: '2.0.0-beta.2-full;echo',
        digest: FULL_DIGEST,
        platforms: ['linux/amd64'],
      },
    ];
    target.distribution.native.assets = ["cpamp'(bad)_linux_amd64.tar.gz"];
    mocks.updates.status = {
      ...mocks.updates.status!,
      deployment_variant: 'docker-full',
      target,
    };
    await renderPage();
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });

    const expectedImage = `seakee/cpamp$(id)'test:2.0.0-beta.2-full;echo@${FULL_DIGEST}`;
    expect(text(renderer!.root)).toContain(`manager_updates.docker_compose_hint:${expectedImage}`);

    await act(async () => {
      renderer!.root.findByProps({ id: 'manager-docker-mode-run' }).props.onClick({});
    });
    expect(text(renderer!.root)).toContain(
      `docker pull 'seakee/cpamp$(id)'\\''test:2.0.0-beta.2-full;echo@${FULL_DIGEST}'`
    );

    await act(async () => {
      renderer!.root.findByProps({ id: 'manager-deployment-native' }).props.onClick();
    });
    const nativeText = text(renderer!.root);
    expect(nativeText).toContain(
      "curl -fLO 'https://github.com/cpamp-hq/cpamp/releases/download/v2.0.0-beta.2/cpamp'\\''(bad)_linux_amd64.tar.gz'"
    );
    expect(nativeText).toContain(
      "tar -xzf 'cpamp'\\''(bad)_linux_amd64.tar.gz'"
    );
    expect(nativeText).toContain(
      "sudo ./'cpamp'\\''(bad)_linux_amd64'/cpampctl upgrade --home /opt/cpamp"
    );
    expect(nativeText).not.toContain('systemctl start');
  });

  it('falls back safely when dockerTarget starts with a hyphen or contains invalid compose service characters', async () => {
    await renderPage();
    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    const targetInput = renderer!.root.findByProps({ id: 'manager-docker-target' });

    for (const badTarget of ['-f', '-f evil.yml', '--help', '  --profile foo  ', '   ', 'bad;id']) {
      await act(async () => {
        targetInput.props.onChange({ target: { value: badTarget } });
      });
      const content = text(renderer!.root);
      expect(content).toContain(
        'docker compose pull cpamp && docker compose up -d cpamp'
      );
      expect(content).not.toContain('docker compose pull -');
      expect(content).not.toContain('docker compose up -d -');
    }

    await act(async () => {
      targetInput.props.onChange({ target: { value: '  cpamp_prod-2.service  ' } });
    });
    expect(text(renderer!.root)).toContain(
      'docker compose pull cpamp_prod-2.service && docker compose up -d cpamp_prod-2.service'
    );
  });

  it('includes docker-compose.v2-embedded.yml and {{image}} guidance in docker_compose_hint across all locales', () => {
    const locales = [
      ['en.json', enLocale],
      ['zh-CN.json', zhCNLocale],
      ['zh-TW.json', zhTWLocale],
      ['ru.json', ruLocale],
    ] as const;
    for (const [name, locale] of locales) {
      const hint = locale.manager_updates.docker_compose_hint;
      expect(hint, `${name} docker_compose_hint`).toContain('docker-compose.yml');
      expect(hint, `${name} docker_compose_hint`).toContain('docker-compose.v2-embedded.yml');
      expect(hint, `${name} docker_compose_hint`).toContain('{{image}}');
    }
  });

  it('includes cpamp restore-pre-migrate --latest --confirm in recovery_required body strings across all locales', () => {
    const locales = [
      ['en.json', enLocale],
      ['zh-CN.json', zhCNLocale],
      ['zh-TW.json', zhTWLocale],
      ['ru.json', ruLocale],
    ] as const;
    for (const [name, locale] of locales) {
      expect(locale.manager_updates.slot_recovery_required_body, `${name} body`).toContain(
        'cpamp restore-pre-migrate --latest --confirm'
      );
      expect(
        locale.manager_updates.slot_recovery_required_body_no_code,
        `${name} body_no_code`
      ).toContain('cpamp restore-pre-migrate --latest --confirm');
    }
  });

  it('keeps identical manager_updates and cpa_updates key sets across all 4 locales', () => {
    const locales = [enLocale, zhCNLocale, zhTWLocale, ruLocale];
    const enManagerKeys = Object.keys(enLocale.manager_updates).sort();
    const enCPAKeys = Object.keys(enLocale.cpa_updates).sort();
    for (const loc of locales) {
      expect(Object.keys(loc.manager_updates).sort()).toEqual(enManagerKeys);
      expect(Object.keys(loc.cpa_updates).sort()).toEqual(enCPAKeys);
      for (const k of enManagerKeys) {
        expect(String((loc.manager_updates as Record<string, unknown>)[k]).trim()).not.toBe('');
      }
    }
  });

  it('renders dual-version badges and trial auto-rollback alert banner', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'rolled_back',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: 'trial_health_timeout',
        last_rolled_back_slot: 'v2.0.0-beta.3',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    const renderedText = text(renderer!.root);
    expect(renderedText).toContain('v2.0.0-beta.2');
    expect(renderedText).toContain('manager_updates.plaque_base_slot_note:v2.0.0-beta.1');
    expect(renderedText).toContain('manager_updates.slot_rollback_cta:v2.0.0-beta.1');
    expect(renderedText).toContain('manager_updates.trial_rollback_body:v2.0.0-beta.3');
  });

  it('executes one-click prepare with CDN prefix, confirms activation, and reconnects across 503 trial', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.prepareSlot.mockResolvedValue({
      ...mocks.updates.status.self_update!,
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-1',
        target_version: 'v2.0.0-beta.2',
        phase: 'succeeded',
        received_bytes: 1024,
        total_bytes: 1024,
        error_code: '',
      },
    });
    mocks.createAttemptId.mockImplementationOnce(() => 'attempt-0123456789abcdef');
    mocks.activateSlot.mockResolvedValue({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-0123456789abcdef',
    });
    mocks.fetchStatus
      .mockRejectedValueOnce(new ManagerSelfUpdateError('upgrade_trial_verifying', 'trial', 503))
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.2',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'trial',
          active_slot: 'v2.0.0-beta.2',
          active_attempt_id: 'attempt-0123456789abcdef',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.2',
        state: 'up_to_date',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'committed',
          active_slot: 'v2.0.0-beta.2',
          last_attempt_id: 'attempt-0123456789abcdef',
        },
      });

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_source_cdn').props.onClick();
    });
    await act(async () => {
      button('https://ghfast.top/').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    // Upfront single confirmation opens before prepare starts.
    expect(renderer!.root.findByProps({ role: 'dialog' })).toBeTruthy();
    expect(text(renderer!.root)).toContain('manager_updates.update_now_title:v2.0.0-beta.2');
    expect(mocks.prepareSlot).not.toHaveBeenCalled();

    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    // One-click flow automatically chains prepare -> activate with ZERO second confirmation dialog!
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);
    expect(mocks.prepareSlot).toHaveBeenCalledWith('https://manager.test', 'test-key', {
      version: 'v2.0.0-beta.2',
      source: 'cdn',
      cdn_prefix: 'https://ghfast.top/',
    });
    expect(mocks.activateSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      expect.stringMatching(/^attempt-[0-9a-f]{16}$/)
    );
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.2');
    // 1st poll: 503 upgrade_trial_verifying tolerated
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.2');

    // 2nd poll: trial booted -> keeps polling in trial phase
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_trial_countdown:v2.0.0-beta.2');

    // 3rd poll: committed -> shows success banner
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_upgrade_succeeded:v2.0.0-beta.2');
    expect(mocks.updates.refresh).toHaveBeenCalled();
  });

  it('supports standalone offline .tar.gz slot upload when check failed', async () => {
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.1',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      state: 'never_checked',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_error: 'network unreachable',
      last_success_at: '0001-01-01T00:00:00Z',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.uploadSlot.mockResolvedValue({
      ...mocks.updates.status.self_update!,
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'up-1',
        target_version: 'v2.0.0-beta.2',
        phase: 'succeeded',
        received_bytes: 100,
        total_bytes: 100,
        error_code: '',
      },
    });

    await renderPage();
    await act(async () => {
      renderer!.root
        .findAll(
          (node) =>
            node.type === 'button' && text(node).includes('manager_updates.open_offline_install')
        )[0]
        .props.onClick();
    });
    expect(text(drawer())).toContain('manager_updates.drawer_dropzone_title');

    const fileInput = drawer().find((node) => node.type === 'input' && node.props.type === 'file');
    const archive = new File(
      [new Uint8Array([1, 2, 3])],
      'cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz',
      { type: 'application/gzip' }
    );
    await act(async () => {
      fileInput.props.onChange({ target: { files: [archive], value: '' } });
    });
    // 1) Stage-only upload stages into cache without opening modal or auto-activating.
    await act(async () => {
      await button('manager_updates.stage_only_upload_cta').props.onClick();
    });
    expect(mocks.uploadSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      archive,
      expect.any(Function)
    );
    expect(mocks.activateSlot).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);

    // 2) Upload & Update Now opens upfront confirmation and chains upload -> activate seamlessly.
    mocks.createAttemptId.mockReturnValueOnce('attempt-offline-oneclick');
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-offline-oneclick',
    });
    await act(async () => {
      fileInput.props.onChange({ target: { files: [archive], value: '' } });
    });
    await act(async () => {
      button('manager_updates.update_now_upload_cta').props.onClick();
    });
    expect(renderer!.root.findByProps({ role: 'dialog' })).toBeTruthy();
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    expect(mocks.uploadSlot).toHaveBeenCalledTimes(2);
    expect(mocks.activateSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      'attempt-offline-oneclick'
    );
  });

  it('handles same-schema rollback and disables cross-schema rollback', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-26T08:00:00Z',
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => 'attempt-aaaa111122223333');
    mocks.rollbackSlot.mockResolvedValue({
      accepted: true,
      target_version: 'v2.0.0-beta.1',
      attempt_id: 'attempt-aaaa111122223333',
    });
    mocks.fetchStatus.mockResolvedValue({
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'none',
        active_slot: '',
        active_attempt_id: '',
        last_attempt_id: 'attempt-aaaa111122223333',
      },
    });

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    expect(renderer!.root.findByProps({ role: 'dialog' })).toBeTruthy();
    await act(async () => {
      button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });
    expect(mocks.rollbackSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      expect.stringMatching(/^attempt-[0-9a-f]{16}$/)
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_rollback_succeeded:v2.0.0-beta.1');

    // Cross-schema rollback disabled cleanly
    mocks.updates.status = {
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        rollback_available: false,
        rollback_same_schema: false,
        rollback_blocked_reason: 'database schema upgraded across slots',
      },
    };
    await renderPage();
    const blockedText = text(renderer!.root);
    expect(blockedText).toContain('manager_updates.footer_status_schema_blocked');
    expect(
      renderer!.root.findAll(
        (node) =>
          node.type === 'button' && text(node).includes('manager_updates.slot_rollback_cta')
      )
    ).toHaveLength(0);
  });

  it('does not offer already-running or older staged slots as forward activate CTAs', async () => {
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-26T08:00:00Z',
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    expect(
      renderer!.root.findAll(
        (node) =>
          node.type === 'button' &&
          text(node).includes('manager_updates.slot_activate_cta')
      )
    ).toHaveLength(0);

    mocks.updates.status = {
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.3',
      active_slot: 'v2.0.0-beta.3',
      self_update: {
        ...mocks.updates.status.self_update!,
        active_slot: 'v2.0.0-beta.3',
        staged_slots: ['v2.0.0-beta.2', 'v2.0.0-beta.3'],
      },
    };
    await renderPage();
    expect(
      renderer!.root.findAll(
        (node) =>
          node.type === 'button' &&
          text(node).includes('manager_updates.slot_activate_cta')
      )
    ).toHaveLength(0);
  });

  it('correlates reconnect polling by attempt_id so prior attempt rollback does not prematurely terminate retry', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-26T08:00:00Z',
      self_update: {
        supported: true,
        state: 'rolled_back',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2', 'v2.0.0-beta.3'],
        prepare_operation: null,
        last_failure_code: 'trial_health_timeout',
        last_rolled_back_slot: 'v2.0.0-beta.3',
        last_attempt_id: 'attempt-1',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => 'attempt-2');
    mocks.activateSlot.mockResolvedValue({
      accepted: true,
      target_version: 'v2.0.0-beta.3',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-2',
    });
    mocks.fetchStatus
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.2',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'rolled_back',
          last_rolled_back_slot: 'v2.0.0-beta.3',
          last_attempt_id: 'attempt-1',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.3',
        active_slot: 'v2.0.0-beta.3',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'trial',
          active_slot: 'v2.0.0-beta.3',
          active_attempt_id: 'attempt-2',
          last_attempt_id: 'attempt-2',
          last_rolled_back_slot: '',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.3',
        active_slot: 'v2.0.0-beta.3',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'committed',
          active_slot: 'v2.0.0-beta.3',
          last_attempt_id: 'attempt-2',
          last_rolled_back_slot: '',
        },
      });

    await renderPage();
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.3');
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    await act(async () => {
      button('manager_updates.drawer_staged_activate').props.onClick();
    });
    await act(async () => {
      button('manager_updates.slot_activate_confirm').props.onClick();
    });

    // 1st poll: stale attempt-1 last_rolled_back_slot must NOT terminate reconnect polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.3');

    // 2nd poll: attempt-2 trial
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_trial_countdown:v2.0.0-beta.3');

    // 3rd poll: attempt-2 committed
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_upgrade_succeeded:v2.0.0-beta.3');
  });

  it('keeps reconnect polling when post-exec current_version matches but self_update is fallback none or stale attempt_id until committed with matching last_attempt_id', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => 'attempt-42');
    mocks.activateSlot.mockResolvedValue({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-42',
    });
    mocks.fetchStatus
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.2',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'none',
          active_slot: 'v2.0.0-beta.2',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.2',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'committed',
          active_slot: 'v2.0.0-beta.2',
          last_attempt_id: 'attempt-stale',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.2',
        state: 'up_to_date',
        self_update: {
          ...mocks.updates.status.self_update!,
          state: 'committed',
          active_slot: 'v2.0.0-beta.2',
          last_attempt_id: 'attempt-42',
        },
      });

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      button('manager_updates.slot_activate_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.2');

    // 1st poll: current_version matches targetVersion, but self_update is fallback state === 'none' (no last_attempt_id) -> keep polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.2');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_upgrade_succeeded');
    expect(mocks.updates.refresh).not.toHaveBeenCalled();

    // 2nd poll: state === 'committed' with stale last_attempt_id -> keep polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.2');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_upgrade_succeeded');
    expect(mocks.updates.refresh).not.toHaveBeenCalled();

    // 3rd poll: state === 'committed' with matching last_attempt_id -> activation success
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_upgrade_succeeded:v2.0.0-beta.2');
    expect(mocks.updates.refresh).toHaveBeenCalledTimes(1);
  });

  it('renders recovery_required alert banner and disables all slot mutation buttons', async () => {
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-26T08:00:00Z',
      self_update: {
        supported: true,
        state: 'recovery_required',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.3'],
        prepare_operation: null,
        last_failure_code: 'snapshot_restore_failed',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    const rendered = text(renderer!.root);
    expect(rendered).toContain('manager_updates.slot_recovery_required_title');
    expect(rendered).toContain('manager_updates.slot_recovery_required_body');
    expect(rendered).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.3');
    expect(rendered).not.toContain('manager_updates.update_now_cta');
    expect(button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.disabled).toBe(true);
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    expect(button('manager_updates.drawer_staged_activate').props.disabled).toBe(true);
  });

  it('fails closed when activate returns an empty or missing attempt_id at both API and reconnect layers', async () => {
    const actualApi = await vi.importActual<typeof ManagerUpdateApiModule>('./managerUpdateApi');
    const axiosSpy = vi.spyOn(axios, 'request');
    try {
      axiosSpy.mockResolvedValueOnce({
        status: 202,
        data: { accepted: true, target_version: 'v2.0.0-beta.2' },
      } as AxiosResponse);
      await expect(
        actualApi.activateManagerSlot('https://manager.test', 'test-key', 'v2.0.0-beta.2')
      ).rejects.toThrow(/missing attempt_id/);

      axiosSpy.mockResolvedValueOnce({
        status: 202,
        data: { accepted: true, target_version: 'v2.0.0-beta.2', attempt_id: '   ' },
      } as AxiosResponse);
      await expect(
        actualApi.activateManagerSlot('https://manager.test', 'test-key', 'v2.0.0-beta.2')
      ).rejects.toThrow(/missing attempt_id/);

      axiosSpy.mockResolvedValueOnce({
        status: 202,
        data: {
          accepted: true,
          target_version: 'v2.0.0-beta.2',
          attempt_id: 'attempt-0123456789abcdef',
        },
      } as AxiosResponse);
      await expect(
        actualApi.activateManagerSlot('https://manager.test', 'test-key', 'v2.0.0-beta.2')
      ).resolves.toMatchObject({
        accepted: true,
        target_version: 'v2.0.0-beta.2',
        attempt_id: 'attempt-0123456789abcdef',
      });

      axiosSpy.mockResolvedValueOnce({
        status: 202,
        data: { accepted: true, target_version: 'v2.0.0-beta.1' },
      } as AxiosResponse);
      await expect(
        actualApi.rollbackManagerSlot('https://manager.test', 'test-key', 'v2.0.0-beta.2')
      ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 202 });
    } finally {
      axiosSpy.mockRestore();
    }

    // Defense-in-depth: if activate or rollback returns a 202 missing or mismatched attempt_id,
    // treat it as an ambiguous response retaining the submitted attempt_id (never redirecting polling).
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
    } as unknown as SlotActivateAccepted);

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_reconnecting_title');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_upgrade_succeeded');
    expect(mocks.updates.refresh).not.toHaveBeenCalled();
  });

  it('hides empty rollback bar when up_to_date without rollback target, enters focused pipeline on reconnect, and observes standalone trial with server trial_deadline_at', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.1',
      source_commit: 'a'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'slot-a',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-30T08:00:00Z',
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'slot-a',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };

    await renderPage();
    const cpampSection = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const idleText = text(cpampSection);
    expect(idleText).toContain('manager_updates.up_to_date');
    expect(idleText).not.toContain('manager_updates.slot_rollback_cta');
    expect(
      cpampSection.findAll(
        (node) =>
          typeof node.props?.className === 'string' && node.props.className.includes('plaqueInset')
      )
    ).toHaveLength(0);

    // Reloaded page while backend is in trial with trial_deadline_at: enters live progress trial countdown and polls until committed.
    mocks.updates.status = {
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'trial',
        active_slot: 'v2.0.0-beta.2',
        trial_deadline_at: '2026-11-30T10:00:42Z',
      },
    };
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'committed',
        trial_deadline_at: undefined,
      },
    });

    await renderPage();
    const trialText = text(renderer!.root);
    expect(trialText).toContain('manager_updates.control_summary_updating_cpamp');
    expect(trialText).toContain('manager_updates.pipeline_state_trial_countdown:42');
    expect(trialText).not.toContain('manager_updates.up_to_date');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_upgrade_succeeded:v2.0.0-beta.2');
    expect(mocks.updates.refresh).toHaveBeenCalled();
  });

  it('lists staged slots in offline drawer and deletes a staged slot via deleteManagerStagedSlot', async () => {
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.1',
      source_commit: 'a'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: '',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-30T08:00:00Z',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.deleteStagedSlot.mockResolvedValue({
      ...mocks.updates.status.self_update!,
      staged_slots: [],
    });

    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.callout_staged_title:v2.0.0-beta.2');
    expect(button('manager_updates.slot_activate_cta:v2.0.0-beta.2')).toBeDefined();

    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    expect(text(drawer())).toContain('manager_updates.drawer_staged_title');
    expect(text(drawer())).toContain('v2.0.0-beta.2');

    await act(async () => {
      await button('manager_updates.drawer_staged_delete').props.onClick();
    });
    expect(mocks.deleteStagedSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2'
    );
    expect(text(drawer())).toContain('manager_updates.drawer_staged_deleted:v2.0.0-beta.2');
  });

  it('surfaces min_base_epoch_not_met guidance with direct manual upgrade drawer shortcut', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.prepareSlot.mockRejectedValueOnce(
      new ManagerSelfUpdateError('min_base_epoch_not_met', 'base image too old', 409)
    );

    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_error_min_base_epoch');
    await act(async () => {
      button('manager_updates.slot_error_open_manual_upgrade').props.onClick();
    });
    expect(drawer()).toBeDefined();
    expect(text(drawer())).toContain('manager_updates.docker_command_label');
  });

  it('locks mutations read-only on ambiguous switch outcomes until explicit refresh confirms steady state', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.activateSlot.mockRejectedValueOnce(
      new ManagerSelfUpdateError('invalid_response', 'Slot activation response is missing attempt_id', 202)
    );

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });

    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_body');
    expect(button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.disabled).toBe(true);
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // Transient degraded refresh keeps read-only lock active.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        supported: false,
        state: '',
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.disabled).toBe(true);

    // Confirmed steady server state with exact matching attempt_id clears ambiguous switch lock.
    const sentAttemptId = mocks.activateSlot.mock.calls[mocks.activateSlot.mock.calls.length - 1]?.[3] as string;
    expect(sentAttemptId).toMatch(/^attempt-[0-9a-f]{16}$/);
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        ...mocks.updates.status!.self_update!,
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        last_attempt_id: sentAttemptId,
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');
    expect(mocks.updates.refresh).toHaveBeenCalled();

    // Explicit 409 server rejection reports normally without triggering ambiguous lock.
    mocks.activateSlot.mockRejectedValueOnce(
      new ManagerSelfUpdateError('slot_busy', 'another slot operation is in progress', 409)
    );
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');
    expect(button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.disabled).toBe(false);
  });

  it('ignores degraded self_update during rollback polling and correlates rollback attempt_id when present', async () => {
    const actualApi = await vi.importActual<typeof ManagerUpdateApiModule>('./managerUpdateApi');
    const axiosSpy = vi.spyOn(axios, 'request');
    try {
      axiosSpy.mockResolvedValueOnce({
        status: 202,
        data: { accepted: true, target_version: 'v2.0.0-beta.1', attempt_id: '  rb-trimmed-1  ' },
      } as AxiosResponse);
      await expect(
        actualApi.rollbackManagerSlot('https://manager.test', 'test-key', 'v2.0.0-beta.2')
      ).resolves.toEqual({
        accepted: true,
        target_version: 'v2.0.0-beta.1',
        attempt_id: 'rb-trimmed-1',
      });
      // Missing rollback attempt_id must fail closed with invalid_response.
      axiosSpy.mockResolvedValueOnce({
        status: 202,
        data: { accepted: true, target_version: 'v2.0.0-beta.1' },
      } as AxiosResponse);
      await expect(
        actualApi.rollbackManagerSlot('https://manager.test', 'test-key', 'v2.0.0-beta.2')
      ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 202 });
    } finally {
      axiosSpy.mockRestore();
    }

    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => 'rb-attempt-1');
    mocks.rollbackSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.1',
      attempt_id: 'rb-attempt-1',
    });
    mocks.fetchStatus
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        current_version: 'v2.0.0-beta.1',
        self_update: {
          ...mocks.updates.status.self_update!,
          supported: false,
          state: '',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        current_version: 'v2.0.0-beta.1',
        self_update: undefined,
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        current_version: 'v2.0.0-beta.1',
        self_update: {
          ...mocks.updates.status.self_update!,
          supported: true,
          state: 'committed',
          last_attempt_id: 'rb-stale-0',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        current_version: 'v2.0.0-beta.1',
        active_slot: '',
        self_update: {
          ...mocks.updates.status.self_update!,
          supported: true,
          state: 'none',
          active_slot: '',
          last_attempt_id: 'rb-attempt-1',
        },
      });

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });

    // Poll 1: supported=false must not declare rollback success.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_rollback_succeeded');

    // Poll 2: missing self_update must not declare rollback success.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_rollback_succeeded');

    // Poll 3: mismatched attempt_id must not declare rollback success.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_rollback_succeeded');

    // Poll 4: supported steady status with matching attempt_id succeeds.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_rollback_succeeded:v2.0.0-beta.1');
    expect(mocks.updates.refresh).toHaveBeenCalled();
  });

  it('enforces single recovery_required lock across dual-check, open modal, channel select, upgrade commands, and CPA card controls', async () => {
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        scope: 'test-cpa-scope',
        mode: 'managed',
        state: 'update_available',
        current_version: 'v1.0.0',
        target_version: 'v1.1.0',
        channel: 'stable',
        channel_preference: 'auto',
        stale: false,
      } as unknown as CPAUpdateFlow['status'],
    };
    mocks.updates.status = {
      ...mocks.updates.status!,
      target: release('v2.0.0-beta.3'),
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.3'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.3').props.onClick();
    });
    expect(button('manager_updates.slot_activate_confirm').props.disabled).toBe(false);

    // Transition to recovery_required while confirmation modal is open.
    mocks.updates.status = {
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'recovery_required',
        last_failure_code: 'snapshot_restore_failed',
      },
    };
    await renderPage();

    const confirmBtn = button('manager_updates.slot_activate_confirm');
    expect(confirmBtn.props.disabled).toBe(true);
    await act(async () => {
      await confirmBtn.props.onClick();
    });
    expect(mocks.activateSlot).not.toHaveBeenCalled();

    await act(async () => {
      button('common.cancel').props.onClick();
    });

    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).not.toHaveBeenCalled();
    expect(mocks.cpa.check).not.toHaveBeenCalled();

    // CPA controls are locked during recovery_required.
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
    // Duplicate header open_release_drawer is removed during recovery_required; only recovery banner button remains.
    const releaseDrawerBtns = renderer!.root.findAll(
      (node) => node.type === 'button' && text(node).includes('manager_updates.open_release_drawer')
    );
    expect(releaseDrawerBtns).toHaveLength(1);

    // Open drawer -> normal upgrade commands are withheld, recovery command remains, and channel Select is disabled.
    await act(async () => {
      releaseDrawerBtns[0].props.onClick();
    });
    expect(text(drawer())).not.toContain('manager_updates.docker_command_label');
    expect(text(drawer())).toContain('cpamp restore-pre-migrate --latest --confirm');

    await act(async () => {
      button('manager_updates.drawer_tab_offline').props.onClick();
    });
    expect(button('manager_updates.stage_only_upload_cta').props.disabled).toBe(true);
    expect(button('manager_updates.update_now_upload_cta').props.disabled).toBe(true);
    expect(button('manager_updates.drawer_staged_activate').props.disabled).toBe(true);
    expect(button('manager_updates.drawer_staged_delete').props.disabled).toBe(true);
    await act(async () => {
      button('manager_updates.drawer_tab_settings').props.onClick();
    });
    const channelSelect = drawer().findByType(Select);
    expect(channelSelect.props.disabled).toBe(true);
    await act(async () => {
      channelSelect.props.onChange('stable');
    });
    expect(mocks.updates.setChannel).not.toHaveBeenCalled();

    // An unavailable/degraded refresh must NOT clear the latched recovery_required lock.
    mocks.updates.status = {
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        supported: false,
        state: '',
        last_failure_code: '',
      },
    };
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.slot_recovery_required_title');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
    expect(drawer().findByType(Select).props.disabled).toBe(true);
  });

  it('hardens standalone trial polling against degraded snapshots, correlates attempt_id, and syncs nowMs immediately', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();

    // Advance wall clock while idle, then enter standalone trial with 40s remaining.
    vi.setSystemTime(new Date('2026-11-30T10:00:25Z'));
    mocks.updates.status = {
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'trial',
        active_slot: 'v2.0.0-beta.2',
        active_attempt_id: 'trial-att-7',
        trial_deadline_at: '2026-11-30T10:01:05Z',
      },
    };
    mocks.fetchStatus
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        self_update: {
          ...mocks.updates.status.self_update!,
          supported: false,
          state: '',
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        self_update: {
          ...mocks.updates.status.self_update!,
          supported: true,
          state: 'committed',
          active_attempt_id: '',
          last_attempt_id: 'stale-att-0',
          trial_deadline_at: undefined,
        },
      })
      .mockResolvedValueOnce({
        ...mocks.updates.status,
        self_update: {
          ...mocks.updates.status.self_update!,
          supported: true,
          state: 'committed',
          active_attempt_id: '',
          last_attempt_id: 'trial-att-7',
          trial_deadline_at: undefined,
        },
      });

    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.pipeline_state_trial_countdown:40');

    // Poll 1: transient { supported: false, state: '' } keeps trial polling active.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.control_summary_updating_cpamp');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_upgrade_succeeded');

    // Poll 2: mismatched last_attempt_id must keep polling.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_upgrade_succeeded');

    // Poll 3: matching last_attempt_id completes trial.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_upgrade_succeeded:v2.0.0-beta.2');
    expect(mocks.updates.refresh).toHaveBeenCalled();
  });

  it('treats staged_slots as authoritative during prepare polling and disables delete on protected rollback target slot', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.prepareSlot.mockResolvedValueOnce({
      ...mocks.updates.status.self_update!,
      prepare_operation: {
        id: 'op-deleted-1',
        target_version: 'v2.0.0-beta.2',
        phase: 'downloading',
        received_bytes: 512,
        total_bytes: 1024,
        error_code: '',
      },
    });
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        staged_slots: [],
        prepare_operation: {
          id: 'op-deleted-1',
          target_version: 'v2.0.0-beta.2',
          phase: 'succeeded',
          received_bytes: 1024,
          total_bytes: 1024,
          error_code: '',
        },
      },
    });

    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(mocks.activateSlot).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    // Protected rollback_target_version has Delete disabled in offline drawer.
    vi.useRealTimers();
    mocks.updates.status = {
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        staged_slots: ['v2.0.0-beta.2', 'v2.0.0-beta.1', 'v2.0.0-beta.0'],
        prepare_operation: null,
      },
    };
    await renderPage();
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    const deleteBtns = drawer().findAll(
      (node) => node.type === 'button' && text(node).includes('manager_updates.drawer_staged_delete')
    );
    expect(deleteBtns).toHaveLength(3);
    // Sorted descending: v2.0.0-beta.2 (running/protected), v2.0.0-beta.1 (rollback target/protected), v2.0.0-beta.0 (deletable)
    expect(deleteBtns[0].props.disabled).toBe(true);
    expect(deleteBtns[1].props.disabled).toBe(true);
    expect(deleteBtns[2].props.disabled).toBe(false);
  });

  it('renders release_not_found and persistence_failed classified hints and enforces isSafeGuideUrl allowlist', async () => {
    expect(
      isSafeGuideUrl('https://github.com/cpamp-hq/cpamp/releases/tag/v2.0.0-beta.2')
    ).toBe(true);
    expect(isSafeGuideUrl('https://cpamp-docs.seakee.dev/next/operations/update.html')).toBe(true);
    expect(isSafeGuideUrl('https://evil.example/guide')).toBe(false);
    expect(isSafeGuideUrl('https://github.com/other/repo/releases/tag/v1.0.0')).toBe(false);
    expect(isSafeGuideUrl('http://github.com/cpamp-hq/cpamp/releases')).toBe(false);
    expect(isSafeGuideUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeGuideUrl('https://github.com/cpamp-hq/cpamp/../../evil')).toBe(false);
    expect(isSafeGuideUrl('https://github.com/cpamp-hq/cpamp/%2e%2e/evil')).toBe(false);
    expect(isSafeGuideUrl('https://github.com/cpamp-hq/cpamp/releases?next=evil')).toBe(
      false
    );
    expect(isSafeGuideUrl('https://github.com/cpamp-hq/cpamp/releases#frag')).toBe(false);

    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'never_checked',
      target: undefined,
      last_error: 'release info returned HTTP 404',
      last_error_code: 'release_not_found',
    };
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.check_failed_release_not_found_title');
    expect(text(renderer!.root)).toContain('manager_updates.check_failed_release_not_found_hint');

    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'never_checked',
      target: undefined,
      last_error: 'failed to persist state',
      last_error_code: 'persistence_failed',
    };
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.check_failed_persistence_hint');

    // Unsafe upgrade_guide_url is omitted from migration card and release drawer.
    const unsafeRelease = release('v2.0.0-beta.2');
    unsafeRelease.update.breaking = true;
    unsafeRelease.update.migration_required = true;
    unsafeRelease.update.upgrade_guide_url = 'https://evil.example/phish';
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      last_error: undefined,
      last_error_code: undefined,
      target: unsafeRelease,
    };
    await renderPage();
    expect(
      renderer!.root.findAll((node) => node.type === 'a' && node.props.href === 'https://evil.example/phish')
    ).toHaveLength(0);

    await act(async () => {
      button('manager_updates.open_release_drawer').props.onClick();
    });
    expect(
      drawer().findAll((node) => node.type === 'a' && node.props.href === 'https://evil.example/phish')
    ).toHaveLength(0);
  });

  it('keeps old launcher pending rollback and 90s reconnect timeout locked read-only until verified terminal outcome', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-30T08:00:00Z',
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        last_attempt_id: 'activate-old-1',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => 'rb-pending-99');
    mocks.rollbackSlot.mockResolvedValue({
      accepted: true,
      target_version: 'v2.0.0-beta.1',
      attempt_id: 'rb-pending-99',
    });
    // Old launcher still responds during pending rollback with active_attempt_id set and old last_attempt_id.
    const pendingOldLauncherStatus: UpdateStatus = {
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'committed',
        active_attempt_id: 'rb-pending-99',
        last_attempt_id: 'activate-old-1',
      },
    };
    mocks.fetchStatus.mockResolvedValue(pendingOldLauncherStatus);

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });

    // Advance past 90s reconnect timeout -> must remain locked read-only (ambiguousSwitch + reconnectTimedOut).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(92_000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_timeout');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // Refreshing while old launcher still reports pending switch does NOT clear read-only lock.
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // Once new launcher reports verified terminal outcome (last_attempt_id === attempt_id, no active_attempt_id), lock clears.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'none',
        active_slot: '',
        active_attempt_id: '',
        last_attempt_id: 'rb-pending-99',
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
  });

  it('releases busy state if a concurrent DELETE clears prepare_operation while another tab polls', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.prepareSlot.mockResolvedValueOnce({
      ...mocks.updates.status.self_update!,
      prepare_operation: {
        id: 'prep-concurrent-1',
        phase: 'downloading',
        target_version: 'v2.0.0-beta.2',
        received_bytes: 100,
        total_bytes: 1000,
        error_code: '',
      },
    });
    // Next poll sees prepare_operation cleared by a concurrent DELETE from another tab.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        staged_slots: [],
        prepare_operation: null,
      },
    });

    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_progress_downloading');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(button('manager_updates.update_now_cta').props.disabled).toBe(false);
    expect(mocks.activateSlot).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);
  });

  it('surfaces transport-level HTTP 503 persistence_failed errorCode when status is unavailable', async () => {
    mocks.updates.status = null;
    mocks.updates.error = true;
    mocks.updates.errorCode = 'persistence_failed';
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.check_failed_persistence_hint');
  });

  it('requires exact attempt_id match and refuses both prior and unrelated other-tab attempt IDs when unlocking ambiguous switch', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'rolled_back',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: 'manager_startup_failed',
        last_rolled_back_slot: 'v2.0.0-beta.2',
        last_attempt_id: 'attempt-1111111111111111',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.activateSlot.mockRejectedValueOnce(
      new ManagerSelfUpdateError('invalid_response', 'missing attempt_id', 202)
    );

    await renderPage();
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    await act(async () => {
      button('manager_updates.drawer_staged_activate').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    const sentAttemptId = mocks.activateSlot.mock.calls[mocks.activateSlot.mock.calls.length - 1]?.[3] as string;
    expect(sentAttemptId).toMatch(/^attempt-[0-9a-f]{16}$/);
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    // 1) Old historical attempt_id MUST keep read-only lock active.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        last_rolled_back_slot: 'v2.0.0-beta.2',
        last_attempt_id: 'attempt-1111111111111111',
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    // 2) A DIFFERENT, unrelated terminal attempt_id from another tab MUST ALSO keep read-only lock active.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        last_rolled_back_slot: '',
        last_attempt_id: 'attempt-000000000000aaaa',
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // 3) ONLY the exact attempt_id sent by this request clears the read-only lock.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        last_rolled_back_slot: '',
        last_attempt_id: sentAttemptId,
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');
  });

  it('locks both Manager and CPA mutations (including open confirmations) during pending server switch or ambiguous switch', async () => {
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        scope: 'test-cpa-scope',
        mode: 'managed',
        state: 'update_available',
        current_version: 'v1.0.0',
        target_version: 'v1.1.0',
        channel: 'stable',
        channel_preference: 'auto',
        stale: false,
      } as unknown as CPAUpdateFlow['status'],
    };
    // Fresh tab lands while a server-side rollback is pending (active_attempt_id set, state still committed).
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        active_attempt_id: 'rb-pending-fresh-tab',
        last_attempt_id: 'activate-prev-1',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
  });

  it('ignores a degraded unsupported prepare poll snapshot and completes cleanly on the subsequent terminal response', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.prepareSlot.mockResolvedValueOnce({
      ...mocks.updates.status.self_update!,
      prepare_operation: {
        id: 'prep-degraded-1',
        phase: 'downloading',
        target_version: 'v2.0.0-beta.2',
        received_bytes: 128,
        total_bytes: 1024,
        error_code: '',
      },
    });
    // Poll 1: launcher momentarily unreachable -> supported:false without prepare_operation.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        supported: false,
        state: '',
        prepare_operation: null,
      },
    });
    // Poll 2: launcher recovers with succeeded prepare_operation and staged slot.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        supported: true,
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: {
          id: 'prep-degraded-1',
          phase: 'succeeded',
          target_version: 'v2.0.0-beta.2',
          received_bytes: 1024,
          total_bytes: 1024,
          error_code: '',
        },
      },
    });

    mocks.createAttemptId.mockReturnValueOnce('attempt-degraded-poll-1');
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-degraded-poll-1',
    });
    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_progress_downloading');

    // Poll 1 (degraded): must keep polling and stay in live progress without losing prepare state.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_progress_downloading');
    expect(mocks.activateSlot).not.toHaveBeenCalled();

    // Poll 2 (terminal succeeded): automatically chains into activateManagerSlot without a second modal!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(mocks.activateSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      'attempt-degraded-poll-1'
    );
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);
  });

  it('retains pending server switch lock and standalone observation across degraded provider refreshes without reviving older live snapshots', async () => {
    vi.useFakeTimers();
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        scope: 'test-cpa-scope',
        mode: 'managed',
        state: 'update_available',
        current_version: 'v1.0.0',
        target_version: 'v1.1.0',
        channel: 'stable',
        channel_preference: 'auto',
        stale: false,
      } as unknown as CPAUpdateFlow['status'],
    };
    // Step 1: Seed an older steady liveSelfUpdate via a staged DELETE.
    const initialSteady = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date' as const,
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed' as const,
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2', 'v2.0.0-beta.3'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        active_attempt_id: '',
        last_attempt_id: 'attempt-4444444444444444',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.updates.status = initialSteady;
    mocks.deleteStagedSlot.mockResolvedValueOnce({
      ...initialSteady.self_update,
      staged_slots: ['v2.0.0-beta.2'],
    });
    await renderPage();
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    await act(async () => {
      const deletableBtn = renderer!.root
        .findAll(
          (node) =>
            node.type === 'button' &&
            text(node).includes('manager_updates.drawer_staged_delete') &&
            !node.props.disabled
        )[0];
      await deletableBtn.props.onClick();
    });
    expect(mocks.deleteStagedSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.3'
    );

    // Step 2: Provider supersedes with a newer supported pending rollback -> locks BOTH cards.
    const verifiedPending = {
      ...initialSteady,
      self_update: {
        ...initialSteady.self_update,
        staged_slots: ['v2.0.0-beta.2'],
        rollback_available: false,
        active_attempt_id: 'attempt-5555555555555555',
      },
    };
    mocks.updates.status = verifiedPending;
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);

    // Step 3: Background provider refresh delivers degraded HTTP 200 (supported: false).
    // MUST NOT revive the older steady DELETE liveSelfUpdate snapshot!
    mocks.updates.status = {
      ...verifiedPending,
      self_update: {
        ...verifiedPending.self_update,
        supported: false,
        state: '',
        active_attempt_id: '',
      },
    };
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);

    // Step 4: Standalone observer receives supported terminal completion -> unlocks both cards.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...verifiedPending,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        ...verifiedPending.self_update,
        supported: true,
        state: 'rolled_back',
        active_slot: '',
        active_attempt_id: '',
        last_attempt_id: 'attempt-5555555555555555',
      },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mocks.updates.refresh).toHaveBeenCalled();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(false);
  });

  it('keeps async prepare polling alive across degraded provider refreshes without stranding slotBusy', async () => {
    vi.useFakeTimers();
    const initialStatus = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'none' as const,
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.updates.status = initialStatus;
    mocks.prepareSlot.mockResolvedValueOnce({
      ...initialStatus.self_update,
      prepare_operation: {
        id: 'prep-provider-degraded-1',
        phase: 'downloading',
        target_version: 'v2.0.0-beta.2',
        received_bytes: 256,
        total_bytes: 1024,
        error_code: '',
      },
    });
    mocks.fetchStatus.mockResolvedValueOnce({
      ...initialStatus,
      self_update: {
        ...initialStatus.self_update,
        supported: true,
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: {
          id: 'prep-provider-degraded-1',
          phase: 'succeeded',
          target_version: 'v2.0.0-beta.2',
          received_bytes: 1024,
          total_bytes: 1024,
          error_code: '',
        },
      },
    });

    mocks.createAttemptId.mockReturnValueOnce('attempt-prov-degraded-1');
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-prov-degraded-1',
    });
    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_progress_downloading');

    // Background provider refresh delivers degraded HTTP 200 (supported: false, prepare_operation: null).
    mocks.updates.status = {
      ...initialStatus,
      self_update: {
        ...initialStatus.self_update,
        supported: false,
        state: '',
        prepare_operation: null,
      },
    };
    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.slot_progress_downloading');

    // Dedicated poll MUST still be alive and auto-chain into activateManagerSlot on the supported terminal snapshot.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(mocks.activateSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      'attempt-prov-degraded-1'
    );
  });

  it('treats mismatched 202 attempt_id on activate and rollback as ambiguous and retains the submitted attempt_id', async () => {
    // 1) Activate mismatched 202 at page level + API level
    const submittedActivateId = 'attempt-1234567890abcdef';
    const mismatchedActivateId = 'attempt-9999999999999999';
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => submittedActivateId);
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: mismatchedActivateId,
    });

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_reconnecting_title');

    // Refreshing with the mismatched ID MUST NOT unlock; only the submitted ID unlocks.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        last_attempt_id: mismatchedActivateId,
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        last_attempt_id: submittedActivateId,
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');

    // 2) Rollback mismatched 202 at page level
    const submittedRollbackId = 'attempt-fedcba0987654321';
    const mismatchedRollbackId = 'attempt-8888888888888888';
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockImplementationOnce(() => submittedRollbackId);
    mocks.rollbackSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.1',
      attempt_id: mismatchedRollbackId,
    });
    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_reconnecting_title');

    // Refreshing with mismatched rollback ID keeps lock; submitted rollback ID clears it.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'rolled_back',
        active_slot: '',
        last_attempt_id: mismatchedRollbackId,
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'rolled_back',
        active_slot: '',
        last_attempt_id: submittedRollbackId,
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');

    // 3) API helpers directly reject mismatched 202 attempt_id with invalid_response
    const actualApi = await vi.importActual<typeof ManagerUpdateApiModule>('./managerUpdateApi');
    const reqSpy = vi.spyOn(axios, 'request');
    reqSpy.mockResolvedValueOnce({
      status: 202,
      data: {
        accepted: true,
        target_version: 'v2.0.0-beta.2',
        trial_timeout_seconds: 60,
        attempt_id: mismatchedActivateId,
      },
    } as AxiosResponse);
    await expect(
      actualApi.activateManagerSlot(
        'https://manager.test',
        'test-key',
        'v2.0.0-beta.2',
        submittedActivateId
      )
    ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 202 });

    reqSpy.mockResolvedValueOnce({
      status: 202,
      data: {
        accepted: true,
        target_version: 'v2.0.0-beta.1',
        attempt_id: mismatchedRollbackId,
      },
    } as AxiosResponse);
    await expect(
      actualApi.rollbackManagerSlot(
        'https://manager.test',
        'test-key',
        'v2.0.0-beta.2',
        submittedRollbackId
      )
    ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 202 });
    reqSpy.mockRestore();
  });

  it('rejects a deferred out-of-order staged DELETE response when provider already published a newer pending switch', async () => {
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        scope: 'test-cpa-scope',
        mode: 'managed',
        state: 'update_available',
        current_version: 'v1.0.0',
        target_version: 'v1.1.0',
        channel: 'stable',
        channel_preference: 'auto',
        stale: false,
      } as unknown as CPAUpdateFlow['status'],
    };
    const initialSteady = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date' as const,
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed' as const,
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2', 'v2.0.0-beta.3'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        active_attempt_id: '',
        last_attempt_id: 'attempt-4444444444444444',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.updates.status = initialSteady;

    let resolveDeferredDelete!: (value: SelfUpdateStatus) => void;
    mocks.deleteStagedSlot.mockImplementationOnce(
      () =>
        new Promise<SelfUpdateStatus>((resolve) => {
          resolveDeferredDelete = resolve;
        })
    );

    await renderPage();
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });

    // Start staged DELETE, leaving its HTTP response in flight.
    let deletePromise!: Promise<void>;
    await act(async () => {
      const deletableBtn = renderer!.root.findAll(
        (node) =>
          node.type === 'button' &&
          text(node).includes('manager_updates.drawer_staged_delete') &&
          !node.props.disabled
      )[0];
      deletePromise = deletableBtn.props.onClick() as Promise<void>;
    });

    // Before DELETE resolves, another tab starts a rollback and provider publishes pending switch -> BOTH cards lock.
    const newerPendingRollback = {
      ...initialSteady,
      self_update: {
        ...initialSteady.self_update,
        staged_slots: ['v2.0.0-beta.2'],
        rollback_available: false,
        active_attempt_id: 'attempt-7777777777777777',
      },
    };
    mocks.updates.status = newerPendingRollback;
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);

    // Now the stale steady DELETE response arrives out of order -> MUST NOT overwrite or unlock!
    await act(async () => {
      resolveDeferredDelete({
        ...initialSteady.self_update,
        staged_slots: ['v2.0.0-beta.2'],
        active_attempt_id: '',
      });
      await deletePromise;
    });
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);

    // Even a subsequent degraded refresh MUST still hold the newer pending rollback lock.
    mocks.updates.status = {
      ...newerPendingRollback,
      self_update: {
        ...newerPendingRollback.self_update,
        supported: false,
        state: '',
        active_attempt_id: '',
      },
    };
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
  });

  it('prevents a deferred manual recheck for attempt A from overwriting pending attempt B published by the standalone poll', async () => {
    vi.useFakeTimers();
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        scope: 'test-cpa-scope',
        mode: 'managed',
        state: 'update_available',
        current_version: 'v1.0.0',
        target_version: 'v1.1.0',
        channel: 'stable',
        channel_preference: 'auto',
        stale: false,
      } as unknown as CPAUpdateFlow['status'],
    };
    const attemptA = 'attempt-aaaaaaaaaaaaaaaa';
    const attemptB = 'attempt-bbbbbbbbbbbbbbbb';
    const baseStatus = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none' as const,
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        active_attempt_id: '',
        last_attempt_id: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.updates.status = baseStatus;
    mocks.createAttemptId.mockImplementationOnce(() => attemptA);
    mocks.activateSlot.mockRejectedValueOnce(new Error('network drop'));

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    // Provider reports trial for attempt A so standalone observer poll is active concurrently.
    mocks.updates.status = {
      ...baseStatus,
      current_version: 'v2.0.0-beta.2',
      self_update: {
        ...baseStatus.self_update,
        state: 'trial',
        active_slot: 'v2.0.0-beta.2',
        active_attempt_id: attemptA,
      },
    };
    await renderPage();

    // 1st fetchStatus call = manual recheck (deferred, will return terminal attempt A).
    // 2nd fetchStatus call = standalone poll (resolves first with newer pending attempt B).
    let resolveDeferredRecheck!: (value: UpdateStatus) => void;
    mocks.fetchStatus
      .mockImplementationOnce(
        () =>
          new Promise<UpdateStatus>((resolve) => {
            resolveDeferredRecheck = resolve;
          })
      )
      .mockResolvedValueOnce({
        ...baseStatus,
        current_version: 'v2.0.0-beta.2',
        self_update: {
          ...baseStatus.self_update,
          state: 'committed',
          active_slot: 'v2.0.0-beta.2',
          active_attempt_id: attemptB,
          last_attempt_id: attemptA,
        },
      });

    let recheckPromise!: Promise<void>;
    await act(async () => {
      recheckPromise = button('common.refresh').props.onClick() as Promise<void>;
    });

    // Standalone poll runs while recheck is still in flight and publishes pending attempt B.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    // Now the delayed manual recheck resolves with older terminal attempt A (no active_attempt_id).
    // MUST NOT overwrite pending attempt B and MUST NOT clear the ambiguity or mutation locks!
    await act(async () => {
      resolveDeferredRecheck({
        ...baseStatus,
        current_version: 'v2.0.0-beta.2',
        self_update: {
          ...baseStatus.self_update,
          state: 'committed',
          active_slot: 'v2.0.0-beta.2',
          active_attempt_id: '',
          last_attempt_id: attemptA,
        },
      });
      await recheckPromise;
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
  });

  it('unlocks after manual recheck when refresh() publishes a newly decoded matching status', async () => {
    const attemptA = 'attempt-aaaaaaaaaaaaaaaa';
    const baseStatus = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date' as const,
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed' as const,
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        active_attempt_id: '',
        last_attempt_id: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.updates.status = baseStatus;
    mocks.createAttemptId.mockImplementationOnce(() => attemptA);
    mocks.rollbackSlot.mockRejectedValueOnce(new Error('network drop'));

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    // 1) Direct fetch confirms terminal attempt A, AND refresh() publishes a NEWLY DECODED matching status object.
    // MUST unlock cleanly (must NOT invalidate its own verification because refresh() bumped sequence).
    mocks.fetchStatus.mockResolvedValueOnce({
      ...baseStatus,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        ...baseStatus.self_update,
        state: 'rolled_back',
        active_slot: '',
        active_attempt_id: '',
        last_attempt_id: attemptA,
      },
    });
    mocks.updates.refresh.mockImplementationOnce(async () => {
      mocks.updates.status = {
        ...baseStatus,
        current_version: 'v2.0.0-beta.1',
        self_update: {
          ...baseStatus.self_update,
          state: 'rolled_back',
          active_slot: '',
          active_attempt_id: '',
          last_attempt_id: attemptA,
        },
      };
      renderer!.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');
  });

  it('stays locked after manual recheck when refresh() publishes a newer pending switch after direct fetch saw terminal attempt A', async () => {
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        scope: 'test-cpa-scope',
        mode: 'managed',
        state: 'update_available',
        current_version: 'v1.0.0',
        target_version: 'v1.1.0',
        channel: 'stable',
        channel_preference: 'auto',
        stale: false,
      } as unknown as CPAUpdateFlow['status'],
    };
    const attemptA = 'attempt-aaaaaaaaaaaaaaaa';
    const attemptB = 'attempt-bbbbbbbbbbbbbbbb';
    const baseStatus = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      state: 'up_to_date' as const,
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed' as const,
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        active_attempt_id: '',
        last_attempt_id: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.updates.status = baseStatus;
    await renderPage();
    mocks.createAttemptId.mockImplementationOnce(() => attemptA);
    mocks.rollbackSlot.mockRejectedValueOnce(new Error('network drop'));
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');

    mocks.fetchStatus.mockResolvedValueOnce({
      ...baseStatus,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        ...baseStatus.self_update,
        state: 'rolled_back',
        active_slot: '',
        active_attempt_id: '',
        last_attempt_id: attemptA,
      },
    });
    mocks.updates.refresh.mockImplementationOnce(async () => {
      mocks.updates.status = {
        ...baseStatus,
        current_version: 'v2.0.0-beta.1',
        self_update: {
          ...baseStatus.self_update,
          state: 'committed',
          active_slot: 'v2.0.0-beta.2',
          active_attempt_id: attemptB,
          last_attempt_id: attemptA,
        },
      };
      renderer!.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title');
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
  });

  it('renders only the active drawer tab panel and shows distinct running/protected staged badges', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.0',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.3', 'v2.0.0-beta.2', 'v2.0.0-beta.1'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };

    await renderPage();
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });

    const assertTabPanelWiring = (expectedActiveSuffix: 'offline' | 'release' | 'settings') => {
      const tabButtons = drawer().findAll(
        (node) => node.type === 'button' && node.props.role === 'tab'
      );
      const tabPanels = drawer().findAll(
        (node) => node.type === 'div' && node.props.role === 'tabpanel'
      );
      expect(tabButtons).toHaveLength(3);
      expect(tabPanels).toHaveLength(3);
      for (const tabBtn of tabButtons) {
        const controlledId = tabBtn.props['aria-controls'] as string;
        expect(controlledId).toBeTruthy();
        const matchingPanel = tabPanels.find((panel) => panel.props.id === controlledId);
        expect(matchingPanel).toBeDefined();
        const isExpectedActive = controlledId.endsWith(`-panel-${expectedActiveSuffix}`);
        expect(tabBtn.props['aria-selected']).toBe(isExpectedActive);
        expect(matchingPanel!.props.hidden).toBe(!isExpectedActive);
      }
    };

    // Offline tab active: all 3 tabpanel shells stay mounted for valid aria-controls, inactive ones hidden.
    assertTabPanelWiring('offline');
    expect(text(drawer())).toContain('manager_updates.slot_offline_upload_title');
    expect(text(drawer())).toContain('manager_updates.drawer_staged_running');
    expect(text(drawer())).toContain('manager_updates.drawer_staged_protected');
    expect(text(drawer())).toContain('manager_updates.drawer_staged_ready');
    expect(text(drawer())).not.toContain('manager_updates.drawer_diagnostics_title');
    expect(text(drawer())).not.toContain('manager_updates.drawer_release_empty');

    // Switch to Release tab: shows ONLY release panel while keeping all 3 tabpanel shells mounted.
    await act(async () => {
      button('manager_updates.drawer_tab_release').props.onClick();
    });
    assertTabPanelWiring('release');
    expect(text(drawer())).toContain('manager_updates.drawer_release_empty');
    expect(text(drawer())).not.toContain('manager_updates.slot_offline_upload_title');
    expect(text(drawer())).not.toContain('manager_updates.drawer_diagnostics_title');

    // Switch to Settings tab: shows ONLY settings & diagnostics panel while keeping all 3 tabpanel shells mounted.
    await act(async () => {
      button('manager_updates.drawer_tab_settings').props.onClick();
    });
    assertTabPanelWiring('settings');
    expect(text(drawer())).toContain('manager_updates.drawer_diagnostics_title');
    expect(text(drawer())).not.toContain('manager_updates.slot_offline_upload_title');
    expect(text(drawer())).not.toContain('manager_updates.drawer_release_empty');
  });

  it('gracefully falls back when a legacy slot server rejects unknown attempt_id JSON field on rollback', async () => {
    vi.useFakeTimers();
    const actualApi = await vi.importActual<typeof ManagerUpdateApiModule>('./managerUpdateApi');
    const reqSpy = vi.spyOn(axios, 'request');
    // 1st call (with attempt_id): legacy strict JSON decoder returns 400 invalid JSON request body
    reqSpy.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 400'), {
        isAxiosError: true,
        response: {
          status: 400,
          data: { code: 'invalid_request', error: 'invalid JSON request body' },
        },
      })
    );
    // 2nd call (retry without attempt_id): legacy server returns 202 without attempt_id
    reqSpy.mockResolvedValueOnce({
      status: 202,
      data: {
        accepted: true,
        target_version: 'v2.0.0-beta.1',
      },
    } as AxiosResponse);

    mocks.rollbackSlot.mockImplementationOnce((...args: unknown[]) =>
      actualApi.rollbackManagerSlot(
        args[0] as string,
        args[1] as string,
        args[2] as string,
        args[3] as string | undefined
      )
    );

    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        last_attempt_id: 'attempt-old-1',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'rolled_back',
        active_slot: '',
        running_version: 'v2.0.0-beta.1',
      },
    });

    await renderPage('v2.0.0-beta.2');
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });
    expect(reqSpy).toHaveBeenCalledTimes(2);
    expect(reqSpy.mock.calls[0]?.[0]?.data).toMatchObject({
      expected_active_slot: 'v2.0.0-beta.2',
      attempt_id: expect.stringMatching(/^attempt-[0-9a-f]{16}$/),
    });
    expect(reqSpy.mock.calls[1]?.[0]?.data).toEqual({
      expected_active_slot: 'v2.0.0-beta.2',
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_rollback_reconnecting_title:v2.0.0-beta.1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_rollback_succeeded:v2.0.0-beta.1');
    expect(text(renderer!.root)).toContain('manager_updates.reload_panel_cta');
    reqSpy.mockRestore();
  });

  it('keeps rollback outcome ambiguous without legacyNoAttemptId when legacy 400 retry returns non-202 or unaccepted body', async () => {
    const actualApi = await vi.importActual<typeof ManagerUpdateApiModule>('./managerUpdateApi');
    const reqSpy = vi.spyOn(axios, 'request');
    const legacyParseError = () =>
      Object.assign(new Error('Request failed with status code 400'), {
        isAxiosError: true,
        response: {
          status: 400,
          data: { code: 'invalid_request', error: 'invalid JSON request body' },
        },
      });

    // 1) Direct API guardrails: 204 empty, 200 OK, 202 accepted:false, and 202 blank target_version all fail closed.
    reqSpy.mockRejectedValueOnce(legacyParseError());
    reqSpy.mockResolvedValueOnce({ status: 204, data: undefined } as AxiosResponse);
    await expect(
      actualApi.rollbackManagerSlot(
        'https://manager.test',
        'test-key',
        'v2.0.0-beta.2',
        'attempt-1111222233334444'
      )
    ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 204 });

    reqSpy.mockRejectedValueOnce(legacyParseError());
    reqSpy.mockResolvedValueOnce({
      status: 200,
      data: { accepted: true, target_version: 'v2.0.0-beta.1' },
    } as AxiosResponse);
    await expect(
      actualApi.rollbackManagerSlot(
        'https://manager.test',
        'test-key',
        'v2.0.0-beta.2',
        'attempt-1111222233334444'
      )
    ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 200 });

    reqSpy.mockRejectedValueOnce(legacyParseError());
    reqSpy.mockResolvedValueOnce({
      status: 202,
      data: { accepted: false, target_version: 'v2.0.0-beta.1' },
    } as AxiosResponse);
    await expect(
      actualApi.rollbackManagerSlot(
        'https://manager.test',
        'test-key',
        'v2.0.0-beta.2',
        'attempt-1111222233334444'
      )
    ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 202 });

    reqSpy.mockRejectedValueOnce(legacyParseError());
    reqSpy.mockResolvedValueOnce({
      status: 202,
      data: { accepted: true, target_version: '   ' },
    } as AxiosResponse);
    await expect(
      actualApi.rollbackManagerSlot(
        'https://manager.test',
        'test-key',
        'v2.0.0-beta.2',
        'attempt-1111222233334444'
      )
    ).rejects.toMatchObject({ code: 'invalid_response', httpStatus: 202 });

    // 2) End-to-end page behavior: a 204 retry enters ambiguousSwitch WITHOUT legacyNoAttemptId,
    //    so a subsequent refresh showing v2.0.0-beta.1 with an older last_attempt_id stays locked!
    reqSpy.mockRejectedValueOnce(legacyParseError());
    reqSpy.mockResolvedValueOnce({ status: 204, data: '' } as AxiosResponse);
    mocks.createAttemptId.mockImplementationOnce(() => 'attempt-deadbeefcafefeed');
    mocks.rollbackSlot.mockImplementationOnce((...args: unknown[]) =>
      actualApi.rollbackManagerSlot(
        args[0] as string,
        args[1] as string,
        args[2] as string,
        args[3] as string | undefined
      )
    );

    const rolledBackWithoutMatchingAttempt: UpdateStatus = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'rolled_back',
        active_slot: '',
        running_version: 'v2.0.0-beta.1',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: false,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: 'v2.0.0-beta.2',
        last_attempt_id: 'attempt-old-unrelated',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };

    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        last_attempt_id: 'attempt-old-1',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };

    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });

    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_reconnecting_title');

    // Explicit refresh returns target version v2.0.0-beta.1, but last_attempt_id does NOT match
    // attempt-deadbeefcafefeed — must stay locked because legacyNoAttemptId was NEVER granted!
    mocks.fetchStatus.mockResolvedValueOnce(rolledBackWithoutMatchingAttempt);

    await act(async () => {
      await button('common.refresh').props.onClick();
    });

    expect(text(renderer!.root)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(renderer!.root)).not.toContain(
      'manager_updates.slot_rollback_succeeded:v2.0.0-beta.1'
    );

    // Only an exact matching last_attempt_id clears the ambiguous lock.
    mocks.fetchStatus.mockResolvedValueOnce({
      ...rolledBackWithoutMatchingAttempt,
      self_update: {
        ...rolledBackWithoutMatchingAttempt.self_update!,
        last_attempt_id: 'attempt-deadbeefcafefeed',
      },
    });
    await act(async () => {
      await button('common.refresh').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_switch_ambiguous_title');
    reqSpy.mockRestore();
  });

  it('separates manual rollback from trial auto-rollback, suppresses auto-promotion, and toggles reload_panel_cta by __APP_VERSION__', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-26T08:00:00Z',
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockReturnValue('attempt-rb-manual-1');
    mocks.rollbackSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.1',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-rb-manual-1',
    });
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'none',
        active_slot: '',
        running_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        last_attempt_id: 'attempt-rb-manual-1',
        last_rolled_back_slot: 'v2.0.0-beta.2',
      },
    });

    await renderPage('v2.0.0-beta.1');
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });

    const duringRollback = text(renderer!.root);
    expect(duringRollback).toContain('manager_updates.slot_rollback_reconnecting_title:v2.0.0-beta.1');
    expect(duringRollback).not.toContain('manager_updates.pipeline_title');
    expect(duringRollback).not.toContain('manager_updates.slot_staged_hint');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    const afterRollback = text(renderer!.root);
    expect(afterRollback).toContain('manager_updates.slot_rollback_succeeded:v2.0.0-beta.1');
    expect(afterRollback).not.toContain('manager_updates.trial_rollback_title');
    expect(afterRollback).not.toContain('manager_updates.pipeline_title');
    expect(afterRollback).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    expect(afterRollback).not.toContain('manager_updates.reload_panel_cta');
    expect(afterRollback).toContain('manager_updates.badge_latest');

    // Canceling activation confirmation from the Offline Drawer keeps manual rollback suppression intact.
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    await act(async () => {
      button('manager_updates.drawer_staged_activate').props.onClick();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_activate_title:v2.0.0-beta.2');
    await act(async () => {
      button('common.cancel').props.onClick();
    });
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    // State 'committed' with non-empty last_rolled_back_slot must never show trial_rollback_title either.
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: 'v2.0.0-beta.2',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockReturnValue('attempt-up-2');
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-up-2',
    });
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        running_version: 'v2.0.0-beta.2',
        last_attempt_id: 'attempt-up-2',
        last_rolled_back_slot: '',
      },
    });
    await renderPage('v2.0.0-beta.1');
    expect(text(renderer!.root)).not.toContain('manager_updates.trial_rollback_title');
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const afterUpgrade = text(renderer!.root);
    expect(afterUpgrade).toContain('manager_updates.slot_upgrade_succeeded:v2.0.0-beta.2');
    expect(afterUpgrade).toContain('manager_updates.reload_panel_cta');
    expect(afterUpgrade).not.toContain('manager_updates.pipeline_title');
  });

  it('isolates crash auto-rollback slot from auto-promotion, marks it failed in drawer, and suppresses channel 404 when offline staged slot is ready', async () => {
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.1',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: '',
      state: 'never_checked',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '0001-01-01T00:00:00Z',
      last_error: 'update source returned HTTP 404',
      last_error_code: 'index_not_found',
      self_update: {
        supported: true,
        state: 'rolled_back',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.3'],
        prepare_operation: null,
        last_failure_code: 'trial_health_timeout',
        last_rolled_back_slot: 'v2.0.0-beta.3',
        last_attempt_id: 'attempt-crash-1',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage('v2.0.0-beta.1');
    const cpampCard = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const crashText = text(cpampCard);
    expect(crashText).toContain('manager_updates.trial_rollback_title');
    expect(crashText).toContain('manager_updates.trial_rollback_manage_staged');
    expect(crashText).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.3');
    expect(crashText).not.toContain('manager_updates.check_failed_index_not_found_title');
    expect(crashText).toContain('manager_updates.plaque_channel_no_newer');
    expect(crashText).not.toContain('manager_updates.up_to_date');

    // Open drawer and verify v2.0.0-beta.3 is badged drawer_staged_failed (not drawer_staged_ready),
    // with both Activate and Delete available.
    await act(async () => {
      button('manager_updates.trial_rollback_manage_staged').props.onClick();
    });
    const drawerText = text(drawer());
    expect(drawerText).toContain('manager_updates.drawer_staged_failed');
    expect(drawerText).not.toContain('manager_updates.drawer_staged_ready');
    expect(button('manager_updates.drawer_staged_activate').props.disabled).toBe(false);
    expect(button('manager_updates.drawer_staged_delete').props.disabled).toBe(false);

    // Dismissing the trial rollback banner hides it for this attempt.
    await act(async () => {
      button('cpa_updates.dismiss').props.onClick();
    });
    expect(text(cpampCard)).not.toContain('manager_updates.trial_rollback_title');

    // With a clean offline staged slot (v2.0.0-beta.2) alongside the failed slot (v2.0.0-beta.3),
    // channel 404 classifiedErrorBlock is suppressed and v2.0.0-beta.2 gets promoted with badge_staged_ready.
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        staged_slots: ['v2.0.0-beta.3', 'v2.0.0-beta.2'],
      },
    };
    await renderPage('v2.0.0-beta.1');
    const readyCardText = text(renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' }));
    expect(readyCardText).toContain('manager_updates.badge_staged_ready');
    expect(readyCardText).toContain('manager_updates.callout_staged_title:v2.0.0-beta.2');
    expect(readyCardText).toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    expect(readyCardText).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.3');
    expect(readyCardText).not.toContain('manager_updates.check_failed_index_not_found_title');
    expect(readyCardText).not.toContain('manager_updates.badge_attention');
  });

  it('hides slot_staged_hint footer during reconnect so it never contradicts slot_reconnecting_title', async () => {
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.1',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: '',
      state: 'never_checked',
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '0001-01-01T00:00:00Z',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockReturnValue('attempt-recon-footer-1');
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-recon-footer-1',
    });

    await renderPage('v2.0.0-beta.1');
    const beforeText = text(renderer!.root);
    expect(beforeText).toContain('manager_updates.slot_staged_hint:v2.0.0-beta.2');

    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });

    const reconnectText = text(renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' }));
    expect(reconnectText).toContain('manager_updates.slot_reconnecting_title:v2.0.0-beta.2');
    expect(reconnectText).toContain('→ v2.0.0-beta.2');
    expect(reconnectText).not.toContain('manager_updates.slot_staged_hint');
    expect(reconnectText).not.toContain('manager_updates.up_to_date');
  });

  it('keeps rolled-back slot suppressed during in-progress re-prepare and prioritizes rollback target in versionStrip over channel release', async () => {
    vi.useFakeTimers();
    // Part 1: Rolling back to v2.0.0-beta.1 while channel advertises v2.0.0-beta.4 shows v2.0.0-beta.1 in versionStrip!
    mocks.updates.status = {
      current_version: 'v2.0.0-beta.2',
      source_commit: 'b'.repeat(40),
      deployment_variant: 'docker-full',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'update_available',
      upgrade_action: 'direct',
      target: release('v2.0.0-beta.4'),
      channel: 'beta',
      channel_preference: 'auto',
      automatic: true,
      stale: false,
      last_success_at: '2026-11-26T08:00:00Z',
      self_update: {
        supported: true,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.createAttemptId.mockReturnValueOnce('attempt-rb-strip-1');
    mocks.rollbackSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.1',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-rb-strip-1',
    });
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      current_version: 'v2.0.0-beta.1',
      active_slot: '',
      target: release('v2.0.0-beta.2'),
      self_update: {
        ...mocks.updates.status.self_update!,
        state: 'none',
        active_slot: '',
        running_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        last_attempt_id: 'attempt-rb-strip-1',
      },
    });

    await renderPage('v2.0.0-beta.1');
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_rollback_confirm_btn').props.onClick();
    });

    const rollbackStripText = text(
      renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' })
    );
    expect(rollbackStripText).toContain('→ v2.0.0-beta.1');
    expect(rollbackStripText).not.toContain('→ v2.0.0-beta.4');
    // Complete rollback; now channel advertises v2.0.0-beta.2, which is already in staged_slots
    // from before the rollback (suppressed by manualRollbackSuppressed).
    mocks.updates.refresh.mockImplementationOnce(async () => {
      mocks.updates.status = {
        ...mocks.updates.status!,
        current_version: 'v2.0.0-beta.1',
        active_slot: '',
        target: release('v2.0.0-beta.2'),
        self_update: {
          ...mocks.updates.status!.self_update!,
          state: 'none',
          active_slot: '',
          running_version: 'v2.0.0-beta.1',
          rollback_available: false,
          rollback_target_version: '',
          last_attempt_id: 'attempt-rb-strip-1',
          staged_slots: ['v2.0.0-beta.2'],
        },
      };
      return mocks.updates.status;
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await renderPage('v2.0.0-beta.1');

    // Part 2: Clicking Prepare returns staged_slots STILL containing old ['v2.0.0-beta.2']
    // alongside a new in-progress prepare_operation ('downloading').
    // Must NOT open confirmation for old slot and must keep polling until new op succeeds!
    mocks.prepareSlot.mockResolvedValueOnce({
      ...mocks.updates.status!.self_update!,
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-reprepare-beta2',
        target_version: 'v2.0.0-beta.2',
        phase: 'downloading',
        received_bytes: 256,
        total_bytes: 1024,
        error_code: '',
      },
    });

    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });

    expect(mocks.activateSlot).not.toHaveBeenCalled();
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    // If the new prepare fails while old v2.0.0-beta.2 remains on disk, suppression STILL holds!
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: {
          id: 'op-reprepare-beta2',
          target_version: 'v2.0.0-beta.2',
          phase: 'failed',
          received_bytes: 256,
          total_bytes: 1024,
          error_code: 'download_failed',
        },
      },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mocks.activateSlot).not.toHaveBeenCalled();
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_activate_cta:v2.0.0-beta.2');
    // Only when a retry prepare operation genuinely succeeds does suppression clear and confirmation open!
    mocks.prepareSlot.mockResolvedValueOnce({
      ...mocks.updates.status!.self_update!,
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-reprepare-beta2-ok',
        target_version: 'v2.0.0-beta.2',
        phase: 'downloading',
        received_bytes: 512,
        total_bytes: 1024,
        error_code: '',
      },
    });
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: {
          id: 'op-reprepare-beta2-ok',
          target_version: 'v2.0.0-beta.2',
          phase: 'succeeded',
          received_bytes: 1024,
          total_bytes: 1024,
          error_code: '',
        },
      },
    });
    mocks.createAttemptId.mockReturnValueOnce('attempt-reprep-ok-1');
    mocks.activateSlot.mockResolvedValueOnce({
      accepted: true,
      target_version: 'v2.0.0-beta.2',
      trial_timeout_seconds: 60,
      attempt_id: 'attempt-reprep-ok-1',
    });
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.update_now_confirm').props.onClick();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(mocks.activateSlot).toHaveBeenCalledWith(
      'https://manager.test',
      'test-key',
      'v2.0.0-beta.2',
      'attempt-reprep-ok-1'
    );
  });

  it('auto-checks embedded CPA once on mount when never_checked or stale without last_error, and skips when errored, external, or locked', async () => {
    // 1) Embedded CPA with state: 'never_checked' and no last_error triggers cpa.check() once on mount.
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      statusError: false,
      status: {
        mode: 'embedded',
        state: 'never_checked',
        current_version: '7.1.0',
        last_success_at: '0001-01-01T00:00:00Z',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);

    // Re-rendering with same scope does not re-trigger cpa.check().
    await renderPage();
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);

    // 2) Embedded CPA with stale: true and no last_error triggers cpa.check() once on fresh mount.
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.cpa = {
      ...mocks.cpa,
      status: {
        mode: 'embedded',
        state: 'up_to_date',
        current_version: '7.1.0',
        last_success_at: '2026-11-20T00:00:00Z',
        stale: true,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);

    // 3) Embedded CPA with existing last_error does NOT auto-trigger cpa.check().
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.cpa = {
      ...mocks.cpa,
      status: {
        mode: 'embedded',
        state: 'never_checked',
        current_version: '7.1.0',
        last_success_at: '0001-01-01T00:00:00Z',
        last_error: 'upstream unreachable',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(mocks.cpa.check).not.toHaveBeenCalled();

    // 4) External CPA does NOT auto-trigger and displays external control summary chip.
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.cpa = {
      ...mocks.cpa,
      canCheck: false,
      status: {
        mode: 'external',
        state: 'managed_externally',
        current_version: '7.1.0',
        last_success_at: '0001-01-01T00:00:00Z',
        stale: true,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(mocks.cpa.check).not.toHaveBeenCalled();
    const externalHeaderText = text(renderer!.root.findByType('header'));
    expect(externalHeaderText).toContain('manager_updates.control_summary_updates_available:1');
    expect(externalHeaderText).not.toContain('7.1.0');
    expect(externalHeaderText).not.toContain('v2.0.0-beta.1');
    const externalCpaCardText = text(
      renderer!.root.findByProps({ 'aria-labelledby': 'cpa-update-title' })
    );
    expect(externalCpaCardText).toContain('cpa_updates.managed_externally');
    expect(externalCpaCardText).toContain('cpa_updates.external');
    // 5) Embedded CPA never_checked does NOT auto-trigger while CPAMP is in trial/mutation lock.
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        supported: true,
        state: 'trial',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    mocks.cpa = {
      ...mocks.cpa,
      canCheck: true,
      status: {
        mode: 'embedded',
        state: 'never_checked',
        current_version: '7.1.0',
        last_success_at: '0001-01-01T00:00:00Z',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(mocks.cpa.check).not.toHaveBeenCalled();
  });

  it('fault-isolates check_all_now and card checks when CPAMP has slotBusy or one product is external/busy', async () => {
    const selfBase: SelfUpdateStatus = {
      supported: true,
      state: 'none',
      active_slot: '',
      base_version: 'v2.0.0-beta.1',
      rollback_available: false,
      rollback_target_version: '',
      rollback_same_schema: true,
      rollback_blocked_reason: '',
      staged_slots: [],
      prepare_operation: null,
      last_failure_code: '',
      last_rolled_back_slot: '',
      cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
    };
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: selfBase,
    };
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      status: {
        mode: 'embedded',
        state: 'up_to_date',
        current_version: '7.1.0',
        last_success_at: '2026-11-25T09:00:00Z',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };

    let resolvePrepare!: (value: SelfUpdateStatus) => void;
    mocks.prepareSlot.mockImplementationOnce(
      () =>
        new Promise<SelfUpdateStatus>((resolve) => {
          resolvePrepare = resolve;
        })
    );

    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    let preparePromise!: Promise<void>;
    await act(async () => {
      preparePromise = button('manager_updates.update_now_confirm').props.onClick() as Promise<void>;
    });

    // While CPAMP slotBusy is active, top-bar check_all_now stays enabled and checks idle CPA only.
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).not.toHaveBeenCalled();
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePrepare(selfBase);
      await preparePromise;
    });

    // Symmetrically, when CPA is external (not checkable), check_all_now stays enabled and checks CPAMP only.
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.cpa = {
      ...mocks.cpa,
      canCheck: false,
      status: {
        mode: 'external',
        state: 'managed_externally',
        current_version: '7.1.0',
        last_success_at: '0001-01-01T00:00:00Z',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).toHaveBeenCalledTimes(1);
    expect(mocks.cpa.check).not.toHaveBeenCalled();

    // When CPAMP check is busy, both CPA's independent check AND global check_all_now remain enabled to check idle CPA.
    vi.mocked(mocks.updates.check).mockClear();
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.updates.busy = true;
    mocks.cpa = {
      ...mocks.cpa,
      canCheck: true,
      busy: false,
      status: {
        mode: 'embedded',
        state: 'up_to_date',
        current_version: '7.1.0',
        last_success_at: '2026-11-25T09:00:00Z',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).not.toHaveBeenCalled();
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);

    // Conversely, when CPA check is busy, both CPAMP's independent check AND global check_all_now remain enabled to check idle CPAMP.
    vi.mocked(mocks.updates.check).mockClear();
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.updates.busy = false;
    mocks.cpa = {
      ...mocks.cpa,
      canCheck: false,
      busy: true,
    };
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);
    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).toHaveBeenCalledTimes(1);
    expect(mocks.cpa.check).not.toHaveBeenCalled();

    // Only when BOTH CPAMP and CPA are already checking is check_all_now disabled in loading state.
    mocks.updates.busy = true;
    await renderPage();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // Mid-flight transition: CPAMP is preparing (slotBusy) when Check All starts a deferred CPA check;
    // if CPAMP's prepare then fails while CPA check is still in flight, Check All immediately re-enables
    // and dispatches CPAMP check without waiting for CPA check to finish or double-firing CPA.
    mocks.updates.busy = false;
    vi.mocked(mocks.updates.check).mockClear();
    vi.mocked(mocks.cpa.check).mockClear();
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      state: 'update_available',
      upgrade_action: 'direct',
      target: release('v2.0.0-beta.2'),
      self_update: selfBase,
    };
    let rejectMidFlightPrepare!: (err: Error) => void;
    mocks.prepareSlot.mockImplementationOnce(
      () =>
        new Promise<SelfUpdateStatus>((_, rej) => {
          rejectMidFlightPrepare = rej;
        })
    );
    let resolveDeferredCPACheck!: () => void;
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      busy: false,
      check: vi.fn(
        () =>
          new Promise<void>((res) => {
            resolveDeferredCPACheck = res;
          })
      ),
      status: {
        mode: 'embedded',
        state: 'up_to_date',
        current_version: '7.1.0',
        last_success_at: '2026-11-25T09:00:00Z',
        stale: false,
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();

    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    let midPreparePromise!: Promise<void>;
    await act(async () => {
      midPreparePromise = button('manager_updates.update_now_confirm').props.onClick() as Promise<void>;
    });
    // Click Check All while CPAMP is preparing: starts deferred CPA check only; both targets now busy -> disabled.
    let firstGlobalCheck!: Promise<void>;
    await act(async () => {
      firstGlobalCheck = button('manager_updates.check_all_now').props.onClick() as Promise<void>;
    });
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);
    expect(mocks.updates.check).not.toHaveBeenCalled();
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // CPAMP prepare fails while CPA check is STILL in flight -> CPAMP becomes eligible, Check All immediately re-enables!
    await act(async () => {
      rejectMidFlightPrepare(new Error('network error'));
      await midPreparePromise;
    });
    expect(button('manager_updates.check_all_now').props.disabled).toBe(false);

    await act(async () => {
      await button('manager_updates.check_all_now').props.onClick();
    });
    expect(mocks.updates.check).toHaveBeenCalledTimes(1);
    expect(mocks.cpa.check).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDeferredCPACheck();
      await firstGlobalCheck;
    });
  });

  it('locks both CPAMP and CPA immediately upon activate or rollback submission before HTTP 202 acceptance arrives', async () => {
    const selfStaged: SelfUpdateStatus = {
      supported: true,
      state: 'none',
      active_slot: '',
      base_version: 'v2.0.0-beta.1',
      rollback_available: false,
      rollback_target_version: '',
      rollback_same_schema: true,
      rollback_blocked_reason: '',
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: null,
      last_failure_code: '',
      last_rolled_back_slot: '',
      cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
    };
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      state: 'up_to_date',
      target: undefined,
      self_update: selfStaged,
    };
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      initialized: true,
      canCheck: true,
      canPrepare: true,
      status: {
        mode: 'embedded',
        state: 'update_available',
        current_version: '8.0.55',
        target_version: '8.1.8',
        last_success_at: '2026-11-30T08:00:00Z',
        stale: false,
        prepare_supported: true,
        activate_supported: true,
        actionable: true,
      },
    };

    // 1) Deferred activation submission locks both cards & suppresses CPA mount auto-check before 202 resolves.
    let resolveActivate!: (res: ManagerUpdateApiModule.SlotActivateAccepted) => void;
    mocks.createAttemptId.mockReturnValueOnce('attempt-submit-act-1');
    mocks.activateSlot.mockImplementationOnce(
      () =>
        new Promise<ManagerUpdateApiModule.SlotActivateAccepted>((res) => {
          resolveActivate = res;
        })
    );
    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    let submitActPromise!: Promise<void>;
    await act(async () => {
      submitActPromise = button('manager_updates.slot_activate_confirm').props.onClick() as Promise<void>;
    });

    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
    // Even if CPA reports never_checked while switchSubmitting is in flight, auto-check must NOT fire.
    mocks.cpa = {
      ...mocks.cpa,
      scope: 'scope-during-switch-submit',
      status: {
        ...mocks.cpa.status!,
        state: 'never_checked',
      },
    };
    await renderPage();
    expect(mocks.cpa.check).not.toHaveBeenCalled();

    await act(async () => {
      resolveActivate({
        accepted: true,
        target_version: 'v2.0.0-beta.2',
        trial_timeout_seconds: 60,
        attempt_id: 'attempt-submit-act-1',
      });
      await submitActPromise;
    });
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);

    // 2) Deferred rollback submission likewise locks both cards before 202 resolves.
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      active_slot: 'v2.0.0-beta.2',
      self_update: {
        ...selfStaged,
        state: 'committed',
        active_slot: 'v2.0.0-beta.2',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
      },
    };
    mocks.cpa = {
      ...mocks.cpa,
      scope: 'scope-rb-submit',
      status: {
        ...mocks.cpa.status!,
        state: 'update_available',
      },
    };
    let resolveRollback!: (res: ManagerUpdateApiModule.SlotRollbackAccepted) => void;
    mocks.createAttemptId.mockReturnValueOnce('attempt-submit-rb-1');
    mocks.rollbackSlot.mockImplementationOnce(
      () =>
        new Promise<ManagerUpdateApiModule.SlotRollbackAccepted>((res) => {
          resolveRollback = res;
        })
    );
    await renderPage();
    await act(async () => {
      button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.onClick();
    });
    let submitRbPromise!: Promise<void>;
    await act(async () => {
      submitRbPromise = button('manager_updates.slot_rollback_confirm_btn').props.onClick() as Promise<void>;
    });

    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(button('cpa_updates.update_now_action').props.disabled).toBe(true);
    await act(async () => {
      resolveRollback({
        accepted: true,
        target_version: 'v2.0.0-beta.1',
        trial_timeout_seconds: 60,
        attempt_id: 'attempt-submit-rb-1',
      });
      await submitRbPromise;
    });
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
  });

  it('converges L0 PageControlBar aggregate conclusions and calm index_not_found tone across CPAMP and CPA', async () => {
    mocks.cpa.available = true;
    mocks.cpa.initialized = true;
    mocks.cpa.canCheck = true;

    // 1) Both up to date -> is-success + control_summary_all_normal, zero version numbers in header, zero idle contextualBody.
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      target: undefined,
    };
    mocks.cpa.status = {
      mode: 'embedded',
      state: 'up_to_date',
      current_version: '7.1.0',
      target_version: '7.1.0',
      last_success_at: '2026-11-25T09:00:00Z',
      stale: false,
      prepare_supported: false,
      activate_supported: false,
      actionable: false,
    };
    await renderPage();
    let pageHeader = renderer!.root.findByType('header');
    let headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-success');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_all_normal');
    expect(text(pageHeader)).not.toContain('v2.0.0-beta.1');
    expect(text(pageHeader)).not.toContain('7.1.0');
    const cpampCard = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    expect(
      cpampCard.findAll(
        (node) =>
          typeof node.props?.className === 'string' && node.props.className.includes('contextualBody')
      )
    ).toHaveLength(0);

    // 2) Both have updates -> is-info + control_summary_updates_available:2.
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
    };
    mocks.cpa.status = {
      ...mocks.cpa.status,
      state: 'update_available',
      target_version: '7.2.0',
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-info');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_updates_available:2');

    // 3) First-run CPAMP index_not_found WITH backend's real stale: true (last_success_at zero)
    //    + CPA up_to_date -> calm is-success + control_summary_all_normal (NOT is-warning).
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'never_checked',
      target: undefined,
      stale: true,
      last_success_at: '0001-01-01T00:00:00Z',
      last_error: 'update source returned HTTP 404',
      last_error_code: 'index_not_found',
    };
    mocks.cpa.status = {
      ...mocks.cpa.status,
      state: 'up_to_date',
      target_version: '7.1.0',
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-success');
    expect(headerDot.props.className).not.toContain('is-warning');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_all_normal');

    // 4) First-run CPAMP index_not_found (stale: true, zero cache) + first-run CPA never_checked (stale: true, zero cache)
    //    -> calm is-neutral + not_checked_short (NOT is-warning and NOT claiming all_normal before CPA checks).
    mocks.cpa.status = {
      ...mocks.cpa.status,
      state: 'never_checked',
      last_success_at: '0001-01-01T00:00:00Z',
      stale: true,
      target_version: undefined,
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-neutral');
    expect(headerDot.props.className).not.toContain('is-warning');
    expect(text(pageHeader)).toContain('manager_updates.not_checked_short');

    // 4b) Previously verified CPAMP metadata that later turns 404 / stale -> is-warning + control_summary_check_attention!
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      stale: true,
      last_success_at: '2026-11-29T01:00:00Z',
      last_error: 'update source returned HTTP 404',
      last_error_code: 'index_not_found',
    };
    mocks.cpa.status = {
      ...mocks.cpa.status,
      state: 'up_to_date',
      last_success_at: '2026-11-25T09:00:00Z',
      stale: false,
      target_version: '7.1.0',
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-warning');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_check_attention');

    // 4c) Stale previously-verified CPA metadata -> BOTH dot and summary report is-warning + control_summary_check_attention!
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      stale: false,
      last_error: undefined,
      last_error_code: undefined,
    };
    mocks.cpa.status = {
      ...mocks.cpa.status,
      state: 'up_to_date',
      last_success_at: '2026-11-25T09:00:00Z',
      stale: true,
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-warning');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_check_attention');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_all_normal');

    // 5) Mixed state (CPA has update_available while CPAMP has network_error) -> BOTH dot and text report warning/attention!
    mocks.updates.status = {
      ...mocks.updates.status!,
      last_error: 'dial tcp: connection refused',
      last_error_code: 'network_error',
    };
    mocks.cpa.status = {
      ...mocks.cpa.status,
      state: 'update_available',
      target_version: '7.2.0',
      stale: false,
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-warning');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_check_attention');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_updates_available');
    // 6) In-flight trial -> is-info + control_summary_switching.
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      last_error: undefined,
      last_error_code: undefined,
      self_update: {
        supported: true,
        state: 'trial',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-info');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_updating_cpamp');

    // 6b) CPA actively downloading -> top PageControlBar reflects control_summary_updating_cpa (NOT stale updates_available count).
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'none',
        active_slot: '',
      },
    };
    mocks.cpa = {
      ...mocks.cpa,
      unresolved: true,
      stage: 'running',
      status: {
        ...mocks.cpa.status!,
        state: 'update_available',
        target_version: '8.1.8',
      },
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-info');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_updating_cpa');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_updates_available');
    mocks.cpa = {
      ...mocks.cpa,
      unresolved: false,
      stage: 'idle',
    };
    // 7) Recovery required -> is-danger + slot_recovery_required_title.
    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        state: 'recovery_required',
      },
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-danger');
    expect(text(pageHeader)).toContain('manager_updates.slot_recovery_required_title');

    // 8) Ambiguous switch -> is-warning + slot_switch_ambiguous_title (NEVER control_summary_all_normal).
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      last_error: undefined,
      last_error_code: undefined,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    mocks.createAttemptId.mockReturnValueOnce('attempt-ambig-hdr-1');
    mocks.activateSlot.mockRejectedValueOnce(new Error('socket hang up'));
    await renderPage();
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      await button('manager_updates.slot_activate_confirm').props.onClick();
    });
    pageHeader = renderer!.root.findByType('header');
    headerDot = pageHeader.find(
      (node) => typeof node.props?.className === 'string' && node.props.className.includes('status-dot')
    );
    expect(headerDot.props.className).toContain('is-warning');
    expect(text(pageHeader)).toContain('manager_updates.slot_switch_ambiguous_title');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_all_normal');
  });

  it('surfaces clean plaque rollback action without SectionActionFooter clutter when running an active slot', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.2',
      base_image_version: 'v2.0.0-beta.1',
      active_slot: 'v2.0.0-beta.2',
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'active',
        active_slot: 'v2.0.0-beta.2',
        base_version: 'v2.0.0-beta.1',
        rollback_available: true,
        rollback_target_version: 'v2.0.0-beta.1',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      },
    };
    await renderPage();
    const cpampCard = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    expect(
      cpampCard.findAll(
        (node) =>
          typeof node.props?.className === 'string' && node.props.className.includes('plaqueInset')
      )
    ).toHaveLength(0);
    expect(text(cpampCard)).toContain('manager_updates.plaque_base_slot_note:v2.0.0-beta.1');
    expect(button('manager_updates.slot_rollback_cta:v2.0.0-beta.1').props.disabled).toBe(false);

    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.3',
      active_slot: 'v2.0.0-beta.3',
      self_update: {
        ...mocks.updates.status!.self_update!,
        active_slot: 'v2.0.0-beta.3',
        rollback_target_version: 'v2.0.0-beta.2',
      },
    };
    await renderPage();
    expect(button('manager_updates.slot_rollback_cta:v2.0.0-beta.2').props.disabled).toBe(false);
  });

  it('never auto-activates from passive prepare recovery after reload without upfront confirmation in this session', async () => {
    vi.useFakeTimers();
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: {
          id: 'op-reloaded-mid-download',
          target_version: 'v2.0.0-beta.2',
          phase: 'downloading',
          received_bytes: 512,
          total_bytes: 1024,
          error_code: '',
        },
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    mocks.fetchStatus.mockResolvedValueOnce({
      ...mocks.updates.status,
      self_update: {
        ...mocks.updates.status.self_update!,
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: {
          id: 'op-reloaded-mid-download',
          target_version: 'v2.0.0-beta.2',
          phase: 'succeeded',
          received_bytes: 1024,
          total_bytes: 1024,
          error_code: '',
        },
      },
    });

    await renderPage();
    expect(text(renderer!.root)).toContain('manager_updates.slot_progress_downloading');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    // Must NOT silently POST /slot/activate or pop an uninvited modal after passive recovery!
    expect(mocks.activateSlot).not.toHaveBeenCalled();
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);
    expect(button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.disabled).toBe(false);
  });

  it('binds update_now confirmation to the exact scope, version, and source, and aborts auto-activation if refresh reveals a lock or scope switch', async () => {
    const beta2Info = mocks.updates.status!.target!;
    mocks.updates.status = {
      ...mocks.updates.status!,
      current_version: 'v2.0.0-beta.1',
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    await renderPage();

    // 1) Open update_now modal for beta.2, then background status moves target to beta.3 -> confirm is disabled!
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    expect(renderer!.root.findByProps({ role: 'dialog' })).toBeTruthy();
    expect(button('manager_updates.update_now_confirm').props.disabled).toBe(false);

    mocks.updates.status = {
      ...mocks.updates.status!,
      target: {
        ...beta2Info,
        release: { ...beta2Info.release, version: 'v2.0.0-beta.3' },
      },
    };
    await renderPage();
    expect(button('manager_updates.update_now_confirm').props.disabled).toBe(true);

    // Switching connection scope closes the stale modal automatically.
    const prevConnection = mocks.updates.connection;
    mocks.updates.connection = { base: 'https://other-manager.test', key: 'other-key' };
    await renderPage();
    expect(renderer!.root.findAllByProps({ role: 'dialog' })).toHaveLength(0);

    // 2) Restore beta.2; if refresh() right after prepare discovers a pendingServerSwitch (active_attempt_id),
    //    executeSlotActivation MUST NOT fire POST /slot/activate!
    mocks.updates.connection = prevConnection;
    mocks.updates.status = {
      ...mocks.updates.status!,
      target: beta2Info,
    };
    mocks.prepareSlot.mockResolvedValueOnce({
      supported: true,
      state: 'none',
      active_slot: '',
      base_version: 'v2.0.0-beta.1',
      rollback_available: false,
      rollback_target_version: '',
      rollback_same_schema: true,
      rollback_blocked_reason: '',
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-sync-ok',
        target_version: 'v2.0.0-beta.2',
        phase: 'succeeded',
        received_bytes: 1024,
        total_bytes: 1024,
        error_code: '',
      },
      last_failure_code: '',
      last_rolled_back_slot: '',
      cdn_presets: [],
    });
    const updatesWithVerified = mocks.updates as typeof mocks.updates & {
      getLatestVerifiedSelfUpdate?: () => SelfUpdateStatus | null;
    };
    updatesWithVerified.getLatestVerifiedSelfUpdate = () =>
      mocks.updates.status?.self_update ?? null;
    mocks.updates.refresh.mockImplementationOnce(async () => {
      mocks.updates.status = {
        ...mocks.updates.status!,
        self_update: {
          ...mocks.updates.status!.self_update!,
          staged_slots: ['v2.0.0-beta.2'],
          active_attempt_id: 'attempt-other-operator',
        },
      };
    });
    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_confirm').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.prepareSlot).toHaveBeenCalledTimes(1);
    expect(mocks.activateSlot).not.toHaveBeenCalled();
    delete updatesWithVerified.getLatestVerifiedSelfUpdate;

  });

  it('reflects card-level trial rollback and CPA failures in PageControlBar overallControl instead of all_normal', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'rolled_back',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_rolled_back_slot: 'v2.0.0-beta.2',
        last_failure_code: 'trial_health_timeout',
        cdn_presets: [],
      },
    };
    mocks.cpa = {
      ...mocks.cpa,
      available: true,
      status: {
        mode: 'embedded',
        state: 'up_to_date',
        current_version: '7.1.0',
        target_version: '7.1.0',
        stale: false,
        last_success_at: '2026-11-25T09:00:00Z',
        prepare_supported: false,
        activate_supported: false,
        actionable: false,
      },
    };
    await renderPage();
    let pageHeader = renderer!.root.findByType('header');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_check_attention');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_all_normal');

    mocks.updates.status = {
      ...mocks.updates.status!,
      self_update: {
        ...mocks.updates.status!.self_update!,
        last_rolled_back_slot: '',
        last_failure_code: '',
      },
    };
    mocks.cpa = {
      ...mocks.cpa,
      stage: 'confirmed_failed',
    };
    await renderPage();
    pageHeader = renderer!.root.findByType('header');
    expect(text(pageHeader)).toContain('manager_updates.control_summary_check_attention');
    expect(text(pageHeader)).not.toContain('manager_updates.control_summary_all_normal');
  });

  it('discards auto-activation consent when terminal prepare evidence has a mismatched operation id and ignores later passive same-version prepares', async () => {
    vi.useFakeTimers();
    try {
      mocks.updates.status = {
        ...mocks.updates.status!,
        state: 'update_available',
        target: release('v2.0.0-beta.2'),
        self_update: {
          supported: true,
          state: 'idle',
          active_slot: '',
          base_version: 'v2.0.0-beta.1',
          rollback_available: false,
          rollback_target_version: '',
          rollback_same_schema: true,
          rollback_blocked_reason: '',
          staged_slots: [],
          prepare_operation: null,
          last_failure_code: '',
          last_rolled_back_slot: '',
          cdn_presets: [],
        },
      };
      mocks.prepareSlot.mockResolvedValueOnce({
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: {
          id: 'op-original',
          target_version: 'v2.0.0-beta.2',
          phase: 'downloading',
          received_bytes: 50,
          total_bytes: 100,
          error_code: '',
        },
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      });
      mocks.fetchStatus
        .mockResolvedValueOnce({
          ...mocks.updates.status!,
          self_update: {
            ...mocks.updates.status!.self_update!,
            staged_slots: ['v2.0.0-beta.2'],
            prepare_operation: {
              id: 'op-other-operator',
              target_version: 'v2.0.0-beta.2',
              phase: 'succeeded',
              received_bytes: 100,
              total_bytes: 100,
              error_code: '',
            },
          },
        })
        .mockResolvedValueOnce({
          ...mocks.updates.status!,
          self_update: {
            ...mocks.updates.status!.self_update!,
            staged_slots: ['v2.0.0-beta.2'],
            prepare_operation: {
              id: 'op-passive-later',
              target_version: 'v2.0.0-beta.2',
              phase: 'succeeded',
              received_bytes: 100,
              total_bytes: 100,
              error_code: '',
            },
          },
        });
      await renderPage();
      await act(async () => {
        button('manager_updates.update_now_cta').props.onClick();
      });
      await act(async () => {
        button('manager_updates.update_now_confirm').props.onClick();
        await Promise.resolve();
      });
      // First poll sees terminal evidence for a DIFFERENT operation id -> must discard consent.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(mocks.activateSlot).not.toHaveBeenCalled();

      // Later a passive unrelated prepare for the same version begins and succeeds -> must NOT auto-activate.
      mocks.updates.status = {
        ...mocks.updates.status!,
        self_update: {
          ...mocks.updates.status!.self_update!,
          staged_slots: [],
          prepare_operation: {
            id: 'op-passive-later',
            target_version: 'v2.0.0-beta.2',
            phase: 'downloading',
            received_bytes: 20,
            total_bytes: 100,
            error_code: '',
          },
        },
      };
      await act(async () => {
        renderer?.update(
          <MemoryRouter initialEntries={['/system/updates']}>
            <ManagerUpdatePage />
          </MemoryRouter>
        );
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1600);
      });
      expect(mocks.activateSlot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('scopes local slotBusy to its originating connection so switching to an idle connection is never left locked by a deferred prepare response', async () => {
    mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    let resolvePrepareA!: (value: SelfUpdateStatus) => void;
    mocks.prepareSlot.mockImplementationOnce(
      () =>
        new Promise<SelfUpdateStatus>((resolve) => {
          resolvePrepareA = resolve;
        })
    );
    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_confirm').props.onClick();
      await Promise.resolve();
    });
    expect(mocks.prepareSlot).toHaveBeenCalledTimes(1);

    // Switch to an idle connection B while A's prepare request is still pending.
    mocks.updates.connection = { base: 'https://manager-b.test', key: 'key-b' };
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        ...mocks.updates.status!.self_update!,
        staged_slots: [],
        prepare_operation: null,
      },
    };
    await act(async () => {
      renderer?.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });
    expect(button('manager_updates.update_now_cta').props.disabled).toBeFalsy();

    // Resolve A's deferred prepare response after switching to B; B must stay unlocked and unaffected.
    await act(async () => {
      resolvePrepareA({
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: {
          id: 'op-a',
          target_version: 'v2.0.0-beta.2',
          phase: 'succeeded',
          received_bytes: 100,
          total_bytes: 100,
          error_code: '',
        },
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(button('manager_updates.update_now_cta').props.disabled).toBeFalsy();
    expect(mocks.activateSlot).not.toHaveBeenCalled();
  });

  it('expires captured auto-activation consent across an A -> B -> A connection round-trip while refresh() is pending', async () => {
    mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    mocks.prepareSlot.mockResolvedValueOnce({
      supported: true,
      state: 'idle',
      active_slot: '',
      base_version: 'v2.0.0-beta.1',
      rollback_available: false,
      rollback_target_version: '',
      rollback_same_schema: true,
      rollback_blocked_reason: '',
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-a-sync',
        target_version: 'v2.0.0-beta.2',
        phase: 'succeeded',
        received_bytes: 100,
        total_bytes: 100,
        error_code: '',
      },
      last_failure_code: '',
      last_rolled_back_slot: '',
      cdn_presets: [],
    });
    let resolveRefresh!: () => void;
    mocks.updates.refresh.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        })
    );
    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_confirm').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.prepareSlot).toHaveBeenCalledTimes(1);
    expect(mocks.updates.refresh).toHaveBeenCalledTimes(1);

    // Switch A -> B -> A while refresh() is still pending.
    mocks.updates.connection = { base: 'https://manager-b.test', key: 'key-b' };
    await act(async () => {
      renderer?.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });
    mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
    await act(async () => {
      renderer?.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });

    // Now resolve the deferred refresh(); expired consent from gen 0 must NOT trigger activateSlot on gen 2.
    await act(async () => {
      resolveRefresh();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.activateSlot).not.toHaveBeenCalled();
  });

  it('scopes accepted reconnect and ambiguous switch locks to their originating connection so idle B stays unlocked and unpolled', async () => {
    vi.useFakeTimers();
    try {
      mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
      mocks.updates.status = {
        ...mocks.updates.status!,
        state: 'update_available',
        target: release('v2.0.0-beta.2'),
        self_update: {
          supported: true,
          state: 'idle',
          active_slot: '',
          base_version: 'v2.0.0-beta.1',
          rollback_available: false,
          rollback_target_version: '',
          rollback_same_schema: true,
          rollback_blocked_reason: '',
          staged_slots: ['v2.0.0-beta.2'],
          prepare_operation: null,
          last_failure_code: '',
          last_rolled_back_slot: '',
          cdn_presets: [],
        },
      };
      mocks.activateSlot.mockResolvedValueOnce({
        accepted: true,
        target_version: 'v2.0.0-beta.2',
        attempt_id: 'attempt-a-202',
        trial_timeout_seconds: 60,
      });
      mocks.createAttemptId.mockReturnValueOnce('attempt-a-202');
      await renderPage();
      await act(async () => {
        button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
      });
      await act(async () => {
        button('manager_updates.slot_activate_confirm').props.onClick();
        await Promise.resolve();
      });
      expect(mocks.activateSlot).toHaveBeenCalledTimes(1);

      // Switch to idle connection B after A received 202 accepted -> B must stay unlocked and never polled.
      mocks.updates.connection = { base: 'https://manager-b.test', key: 'key-b' };
      mocks.updates.status = {
        ...mocks.updates.status!,
        state: 'update_available',
        target: release('v2.0.0-beta.2'),
        self_update: {
          ...mocks.updates.status!.self_update!,
          staged_slots: [],
        },
      };
      await act(async () => {
        renderer?.update(
          <MemoryRouter initialEntries={['/system/updates']}>
            <ManagerUpdatePage />
          </MemoryRouter>
        );
      });
      expect(button('manager_updates.update_now_cta').props.disabled).toBeFalsy();
      mocks.fetchStatus.mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(mocks.fetchStatus).not.toHaveBeenCalled();

      // Now trigger an ambiguous switch on connection A (network failure on activateSlot) and switch to idle B.
      mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
      mocks.updates.status = {
        ...mocks.updates.status!,
        state: 'update_available',
        target: release('v2.0.0-beta.2'),
        self_update: {
          ...mocks.updates.status!.self_update!,
          staged_slots: ['v2.0.0-beta.2'],
        },
      };
      await act(async () => {
        renderer?.update(
          <MemoryRouter initialEntries={['/system/updates']}>
            <ManagerUpdatePage />
          </MemoryRouter>
        );
      });
      mocks.activateSlot.mockRejectedValueOnce(new Error('network reset'));
      await act(async () => {
        button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
      });
      await act(async () => {
        button('manager_updates.slot_activate_confirm').props.onClick();
        await Promise.resolve();
      });
      // Ambiguous switch banner is active on A, then switching to idle B leaves B unlocked.
      mocks.updates.connection = { base: 'https://manager-b.test', key: 'key-b' };
      mocks.updates.status = {
        ...mocks.updates.status!,
        state: 'update_available',
        target: release('v2.0.0-beta.2'),
        self_update: {
          ...mocks.updates.status!.self_update!,
          staged_slots: [],
        },
      };
      await act(async () => {
        renderer?.update(
          <MemoryRouter initialEntries={['/system/updates']}>
            <ManagerUpdatePage />
          </MemoryRouter>
        );
      });
      expect(button('manager_updates.update_now_cta').props.disabled).toBeFalsy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents an older deferred switch response from releasing a newer switch lock or publishing reconnect state across A -> B -> A', async () => {
    mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: ['v2.0.0-beta.2'],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    let resolveActivate1!: (val: SlotActivateAccepted) => void;
    let resolveActivate2!: (val: SlotActivateAccepted) => void;
    mocks.activateSlot
      .mockImplementationOnce(
        () =>
          new Promise<SlotActivateAccepted>((resolve) => {
            resolveActivate1 = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<SlotActivateAccepted>((resolve) => {
            resolveActivate2 = resolve;
          })
      );
    mocks.createAttemptId
      .mockReturnValueOnce('attempt-old-1')
      .mockReturnValueOnce('attempt-new-2');
    await renderPage();

    // Start Switch #1 on A (gen 0).
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      button('manager_updates.slot_activate_confirm').props.onClick();
      await Promise.resolve();
    });
    expect(mocks.activateSlot).toHaveBeenCalledTimes(1);

    // Round-trip A -> B -> A while Switch #1 is still in flight.
    mocks.updates.connection = { base: 'https://manager-b.test', key: 'key-b' };
    await act(async () => {
      renderer?.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });
    mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
    await act(async () => {
      renderer?.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });

    // Start Switch #2 on A (gen 2).
    await act(async () => {
      button('manager_updates.slot_activate_cta:v2.0.0-beta.2').props.onClick();
    });
    await act(async () => {
      button('manager_updates.slot_activate_confirm').props.onClick();
      await Promise.resolve();
    });
    expect(mocks.activateSlot).toHaveBeenCalledTimes(2);
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_reconnecting_title');

    // Stale Switch #1 resolves now — must NOT release Switch #2's lock or publish reconnect for attempt-old-1.
    await act(async () => {
      resolveActivate1({
        accepted: true,
        target_version: 'v2.0.0-beta.2',
        attempt_id: 'attempt-old-1',
        trial_timeout_seconds: 60,
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(button('manager_updates.check_all_now').props.disabled).toBe(true);
    expect(text(renderer!.root)).not.toContain('manager_updates.slot_reconnecting_title');

    // Resolve Switch #2 cleanly.
    await act(async () => {
      resolveActivate2({
        accepted: true,
        target_version: 'v2.0.0-beta.2',
        attempt_id: 'attempt-new-2',
        trial_timeout_seconds: 60,
      });
      await Promise.resolve();
    });
    expect(text(renderer!.root)).toContain('manager_updates.slot_reconnecting_title');
  });

  it('scopes optimisticStaged to the originating connection so a prepared version on A never appears staged on idle B', async () => {
    mocks.updates.connection = { base: 'https://manager-a.test', key: 'key-a' };
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    mocks.prepareSlot.mockResolvedValueOnce({
      supported: true,
      state: 'idle',
      active_slot: '',
      base_version: 'v2.0.0-beta.1',
      rollback_available: false,
      rollback_target_version: '',
      rollback_same_schema: true,
      rollback_blocked_reason: '',
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-a-stage-only',
        target_version: 'v2.0.0-beta.2',
        phase: 'succeeded',
        received_bytes: 100,
        total_bytes: 100,
        error_code: '',
      },
      last_failure_code: '',
      last_rolled_back_slot: '',
      cdn_presets: [],
    });
    let resolveRefresh!: () => void;
    mocks.updates.refresh.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveRefresh = resolve;
        })
    );
    await renderPage();
    await act(async () => {
      button('manager_updates.update_now_cta').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_confirm').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    // A now has optimisticStaged = 'v2.0.0-beta.2' while refresh() is pending.
    expect(button('manager_updates.slot_activate_cta:v2.0.0-beta.2')).toBeDefined();

    // Switch to idle B with no staged slots; A's optimisticStaged must NOT appear on B.
    mocks.updates.connection = { base: 'https://manager-b.test', key: 'key-b' };
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        ...mocks.updates.status!.self_update!,
        staged_slots: [],
        prepare_operation: null,
      },
    };
    await act(async () => {
      renderer?.update(
        <MemoryRouter initialEntries={['/system/updates']}>
          <ManagerUpdatePage />
        </MemoryRouter>
      );
    });
    expect(button('manager_updates.update_now_cta')).toBeDefined();
    expect(
      renderer!.root.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.slot_activate_cta')
      )
    ).toHaveLength(0);
    resolveRefresh();
  });

  it('morphs offline dropzone into a package credential card with progressive version editing and isolated button loading', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      target: undefined,
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    await renderPage();
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });

    // Before selecting a file: dropzone is shown, version override input is hidden.
    expect(text(drawer())).toContain('manager_updates.drawer_dropzone_title');
    expect(
      drawer().findAll((node) => node.type === 'input' && node.props.id === 'manager-drawer-offline-version')
    ).toHaveLength(0);

    const fileInput = drawer().find((node) => node.type === 'input' && node.props.type === 'file');
    const recognized = new File(
      [new Uint8Array([1, 2, 3])],
      'cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz',
      { type: 'application/gzip' }
    );
    await act(async () => {
      fileInput.props.onChange({ target: { files: [recognized], value: '' } });
    });
    // Dropzone morphed into package credential card with auto-detected version pill & collapsed editor.
    expect(text(drawer())).not.toContain('manager_updates.drawer_dropzone_title');
    expect(text(drawer())).toContain('cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz');
    expect(
      drawer().findAll((node) => node.type === 'input' && node.props.id === 'manager-drawer-offline-version')
    ).toHaveLength(0);

    // Expanding version editor explicitly reveals the input; manual edits are scoped strictly to that file.
    await act(async () => {
      button('manager_updates.drawer_edit_version').props.onClick();
    });
    const versionInputA = drawer().findByProps({ id: 'manager-drawer-offline-version' });
    await act(async () => {
      versionInputA.props.onChange({ target: { value: 'v2.0.0-beta.9' } });
    });
    expect(text(drawer())).toContain('v2.0.0-beta.9');

    // Replacing archive A with recognized archive B must drop A's manual override and adopt B's tag.
    const recognizedB = new File(
      [new Uint8Array([9, 8, 7])],
      'cpamp-slot_v2.0.0-beta.3_linux_amd64.tar.gz',
      { type: 'application/gzip' }
    );
    await act(async () => {
      fileInput.props.onChange({ target: { files: [recognizedB], value: '' } });
    });
    expect(text(drawer())).toContain('v2.0.0-beta.3');
    expect(text(drawer())).not.toContain('v2.0.0-beta.9');
    expect(
      drawer().findAll((node) => node.type === 'input' && node.props.id === 'manager-drawer-offline-version')
    ).toHaveLength(0);

    // Selecting an unrecognized filename opens the editor and keeps it mounted after typing a valid tag until Done.
    const unrecognized = new File([new Uint8Array([4, 5])], 'custom-build.tar.gz', {
      type: 'application/gzip',
    });
    await act(async () => {
      fileInput.props.onChange({ target: { files: [unrecognized], value: '' } });
    });
    expect(text(drawer())).toContain('manager_updates.drawer_version_unrecognized');
    const unrecognizedInput = drawer().findByProps({ id: 'manager-drawer-offline-version' });
    await act(async () => {
      unrecognizedInput.props.onChange({ target: { value: 'v2.0.0' } });
    });
    // Must NOT unmount mid-typing once valid tag prefix is reached!
    expect(drawer().findByProps({ id: 'manager-drawer-offline-version' })).toBeDefined();
    await act(async () => {
      unrecognizedInput.props.onChange({ target: { value: 'v2.0.0-beta.4' } });
    });
    expect(drawer().findByProps({ id: 'manager-drawer-offline-version' })).toBeDefined();
    await act(async () => {
      button('manager_updates.drawer_done_editing_version').props.onClick();
    });
    expect(
      drawer().findAll((node) => node.type === 'input' && node.props.id === 'manager-drawer-offline-version')
    ).toHaveLength(0);

    // A matching filename pattern with a non-canonical tag (e.g. "custom") also keeps the editor mounted while typing a valid tag until Done.
    const nonCanonicalNamed = new File(
      [new Uint8Array([6, 7])],
      'cpamp-slot_custom_linux_amd64.tar.gz',
      { type: 'application/gzip' }
    );
    await act(async () => {
      fileInput.props.onChange({ target: { files: [nonCanonicalNamed], value: '' } });
    });
    const nonCanonicalInput = drawer().findByProps({ id: 'manager-drawer-offline-version' });
    await act(async () => {
      nonCanonicalInput.props.onChange({ target: { value: 'v2.0.0' } });
    });
    expect(drawer().findByProps({ id: 'manager-drawer-offline-version' })).toBeDefined();
    await act(async () => {
      nonCanonicalInput.props.onChange({ target: { value: 'v2.0.0-beta.4' } });
    });
    expect(drawer().findByProps({ id: 'manager-drawer-offline-version' })).toBeDefined();
    await act(async () => {
      button('manager_updates.drawer_done_editing_version').props.onClick();
    });
    expect(
      drawer().findAll((node) => node.type === 'input' && node.props.id === 'manager-drawer-offline-version')
    ).toHaveLength(0);

    // Starting a stage-only upload sets loading ONLY on stage_only_upload_cta, never on update_now_upload_cta.
    let resolveUpload!: (val: SelfUpdateStatus) => void;
    mocks.uploadSlot.mockImplementationOnce(
      () =>
        new Promise<SelfUpdateStatus>((resolve) => {
          resolveUpload = resolve;
        })
    );
    await act(async () => {
      button('manager_updates.stage_only_upload_cta').props.onClick();
      await Promise.resolve();
    });
    expect(
      button('manager_updates.stage_only_upload_cta').findAll(
        (node) => node.type === 'span' && node.props.className === 'loading-spinner'
      )
    ).toHaveLength(1);
    expect(
      button('manager_updates.update_now_upload_cta').findAll(
        (node) => node.type === 'span' && node.props.className === 'loading-spinner'
      )
    ).toHaveLength(0);
    await act(async () => {
      resolveUpload({
        ...mocks.updates.status!.self_update!,
        staged_slots: ['v2.0.0-beta.4'],
        prepare_operation: {
          id: 'op-stage-4',
          target_version: 'v2.0.0-beta.4',
          phase: 'succeeded',
          received_bytes: 2,
          total_bytes: 2,
          error_code: '',
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });
  });

  it('derives offline footer spinners strictly from active offline uploads so reopening drawer during an inline upload never spins a stale button', async () => {
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'update_available',
      target: release('v2.0.0-beta.2'),
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    let resolveInlineUpload!: (val: SelfUpdateStatus) => void;
    mocks.uploadSlot
      .mockResolvedValueOnce({
        ...mocks.updates.status!.self_update!,
        staged_slots: [],
        prepare_operation: {
          id: 'op-offline-activate-1',
          target_version: 'v2.0.0-beta.2',
          phase: 'failed',
          received_bytes: 0,
          total_bytes: 3,
          error_code: 'signature_invalid',
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise<SelfUpdateStatus>((resolve) => {
            resolveInlineUpload = resolve;
          })
      );
    await renderPage();

    // Open drawer, select file, click Update Now (which opens confirmation modal and closes drawer via parent).
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    const drawerFileInput = drawer().find((node) => node.type === 'input' && node.props.type === 'file');
    const pkgFile = new File(
      [new Uint8Array([1, 2, 3])],
      'cpamp-slot_v2.0.0-beta.2_linux_amd64.tar.gz',
      { type: 'application/gzip' }
    );
    await act(async () => {
      drawerFileInput.props.onChange({ target: { files: [pkgFile], value: '' } });
    });
    await act(async () => {
      button('manager_updates.update_now_upload_cta').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_confirm').props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Now start an inline upload on the main card and reopen the offline drawer while it is uploading.
    await act(async () => {
      button('manager_updates.slot_source_upload').props.onClick();
    });
    const inlineFileInput = renderer!.root.find(
      (node) => node.type === 'input' && node.props.id === 'manager-slot-upload-file'
    );
    await act(async () => {
      inlineFileInput.props.onChange({ target: { files: [pkgFile], value: '' } });
    });
    await act(async () => {
      button('manager_updates.update_now_upload_cta').props.onClick();
    });
    await act(async () => {
      button('manager_updates.update_now_confirm').props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      button('manager_updates.open_offline_install').props.onClick();
    });
    expect(
      button('manager_updates.stage_only_upload_cta').findAll(
        (node) => node.type === 'span' && node.props.className === 'loading-spinner'
      )
    ).toHaveLength(0);
    expect(
      button('manager_updates.update_now_upload_cta').findAll(
        (node) => node.type === 'span' && node.props.className === 'loading-spinner'
      )
    ).toHaveLength(0);

    resolveInlineUpload({
      ...mocks.updates.status!.self_update!,
      staged_slots: ['v2.0.0-beta.2'],
      prepare_operation: {
        id: 'op-inline-2',
        target_version: 'v2.0.0-beta.2',
        phase: 'succeeded',
        received_bytes: 3,
        total_bytes: 3,
        error_code: '',
      },
    });
  });

  it('provides actionable release empty-state shortcuts, human deployment labels, and short commit SHA copy in settings tab', async () => {
    const fullCommit = '1234567890abcdef1234567890abcdef12345678';
    mocks.updates.status = {
      ...mocks.updates.status!,
      state: 'up_to_date',
      target: undefined,
      deployment_variant: 'docker-full',
      source_commit: fullCommit,
      self_update: {
        supported: true,
        state: 'idle',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: [],
      },
    };
    await renderPage();
    await act(async () => {
      button('manager_updates.open_settings').props.onClick();
    });

    // Settings tab uses fixed auto_check_label, human deployment label, short 8-char SHA, and omits redundant Close footer.
    const settingsText = text(drawer());
    expect(settingsText).toContain('manager_updates.auto_check_label');
    expect(settingsText).toContain('manager_updates.deployment_variant_docker_full');
    expect(settingsText).toContain('12345678');
    expect(settingsText).not.toContain(fullCommit);
    expect(
      drawer().findAll((node) => node.type === 'button' && text(node) === 'common.close')
    ).toHaveLength(0);

    // Clicking copy on commit still copies the full 40-char SHA.
    const copyCommitBtn = drawer().find(
      (node) => node.type === 'button' && node.props['aria-label'] === 'common.copy'
    );
    await act(async () => {
      await copyCommitBtn.props.onClick();
    });
    expect(mocks.copy).toHaveBeenCalledWith(fullCommit);

    // Release tab empty state offers Go to Offline Install shortcut that switches straight to Offline tab.
    await act(async () => {
      button('manager_updates.drawer_tab_release').props.onClick();
    });
    expect(text(drawer())).toContain('manager_updates.drawer_release_empty');
    await act(async () => {
      button('manager_updates.drawer_release_empty_go_offline').props.onClick();
    });
    expect(text(drawer())).toContain('manager_updates.drawer_dropzone_title');
  });

  it('selects matching linux/arm64 slot asset size and enables direct slot upgrade on dual-arch releases', async () => {
    const target = release('v2.0.0-beta.3');
    target.distribution.slot = {
      assets: [
        {
          name: 'cpamp-slot_v2.0.0-beta.3_linux_amd64.tar.gz',
          platform: 'linux/amd64',
          sha256: 'sha256:' + 'c'.repeat(64),
          size: 1024 * 1024,
          min_base_epoch: 1,
          schema_generation: 1,
        },
        {
          name: 'cpamp-slot_v2.0.0-beta.3_linux_arm64.tar.gz',
          platform: 'linux/arm64',
          sha256: 'sha256:' + 'd'.repeat(64),
          size: Math.round(3.5 * 1024 * 1024),
          min_base_epoch: 1,
          schema_generation: 1,
        },
      ],
    };
    mocks.updates.status = {
      ...mocks.updates.status!,
      host_platform: 'linux/arm64',
      target,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.2',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/'],
      },
    };
    await renderPage();
    const cpampCard = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const content = text(cpampCard);
    expect(content).toContain('3.5 MB');
    expect(content).not.toContain('1.0 MB');
    expect(
      cpampCard.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.slot_source_github')
      )
    ).toHaveLength(1);
  });

  it('disables direct slot upgrade and omits amd64 slot size when host_platform is linux/arm64 and release only ships linux/amd64 slot', async () => {
    const target = release('v2.0.0-beta.2');
    mocks.updates.status = {
      ...mocks.updates.status!,
      host_platform: 'linux/arm64',
      target,
      self_update: {
        supported: true,
        state: 'none',
        active_slot: '',
        base_version: 'v2.0.0-beta.1',
        rollback_available: false,
        rollback_target_version: '',
        rollback_same_schema: true,
        rollback_blocked_reason: '',
        staged_slots: [],
        prepare_operation: null,
        last_failure_code: '',
        last_rolled_back_slot: '',
        cdn_presets: ['https://ghfast.top/'],
      },
    };
    await renderPage();
    const cpampCard = renderer!.root.findByProps({ 'aria-labelledby': 'cpamp-update-title' });
    const content = text(cpampCard);
    expect(content).not.toContain('1.0 MB');
    expect(
      cpampCard.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.slot_source_github')
      )
    ).toHaveLength(0);
    expect(
      cpampCard.findAll(
        (node) => node.type === 'button' && text(node).includes('manager_updates.update_now_cta')
      )
    ).toHaveLength(0);
  });

  it('prefers server-reported host_platform over browser navigator when choosing default native asset in drawer', async () => {
    const originalUserAgent = Object.getOwnPropertyDescriptor(globalThis.navigator, 'userAgent');
    const originalPlatform = Object.getOwnPropertyDescriptor(globalThis.navigator, 'platform');
    Object.defineProperty(globalThis.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    });
    Object.defineProperty(globalThis.navigator, 'platform', {
      configurable: true,
      value: 'MacIntel',
    });
    try {
      const target = release('v2.0.0-beta.3');
      target.distribution.native.assets = [
        'cpamp-native-v2_v2.0.0-beta.3_linux_amd64.tar.gz',
        'cpamp-native-v2_v2.0.0-beta.3_linux_arm64.tar.gz',
      ];
      mocks.updates.status = {
        ...mocks.updates.status!,
        deployment_variant: 'native',
        host_platform: 'linux/arm64',
        target,
      };
      await renderPage();
      await act(async () => {
        button('manager_updates.open_release_drawer').props.onClick();
      });

      const assetSelect = renderer!.root.findByProps({ id: 'manager-native-asset' });
      expect(assetSelect.props.value).toBe('cpamp-native-v2_v2.0.0-beta.3_linux_arm64.tar.gz');
      const directLink = renderer!.root.find(
        (node) =>
          node.type === 'a' &&
          typeof node.props.href === 'string' &&
          node.props.href.includes(
            'releases/download/v2.0.0-beta.3/cpamp-native-v2_v2.0.0-beta.3_linux_arm64.tar.gz'
          )
      );
      expect(directLink).toBeDefined();
      expect(text(drawer())).toContain('cpamp-native-v2_v2.0.0-beta.3_linux_arm64.tar.gz');
    } finally {
      if (originalUserAgent) {
        Object.defineProperty(globalThis.navigator, 'userAgent', originalUserAgent);
      }
      if (originalPlatform) {
        Object.defineProperty(globalThis.navigator, 'platform', originalPlatform);
      }
    }
  });

  it('falls back to browser navigator detection for default native asset when host_platform is absent', async () => {
    const originalUserAgent = Object.getOwnPropertyDescriptor(globalThis.navigator, 'userAgent');
    const originalPlatform = Object.getOwnPropertyDescriptor(globalThis.navigator, 'platform');
    Object.defineProperty(globalThis.navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (X11; Linux aarch64)',
    });
    Object.defineProperty(globalThis.navigator, 'platform', {
      configurable: true,
      value: 'Linux aarch64',
    });
    try {
      const target = release('v2.0.0-beta.3');
      target.distribution.native.assets = [
        'cpamp-native-v2_v2.0.0-beta.3_linux_amd64.tar.gz',
        'cpamp-native-v2_v2.0.0-beta.3_linux_arm64.tar.gz',
      ];
      mocks.updates.status = {
        ...mocks.updates.status!,
        deployment_variant: 'native',
        host_platform: undefined,
        target,
      };
      await renderPage();
      await act(async () => {
        button('manager_updates.open_release_drawer').props.onClick();
      });

      const assetSelect = renderer!.root.findByProps({ id: 'manager-native-asset' });
      expect(assetSelect.props.value).toBe('cpamp-native-v2_v2.0.0-beta.3_linux_arm64.tar.gz');
    } finally {
      if (originalUserAgent) {
        Object.defineProperty(globalThis.navigator, 'userAgent', originalUserAgent);
      }
      if (originalPlatform) {
        Object.defineProperty(globalThis.navigator, 'platform', originalPlatform);
      }
    }
  });
});
