import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { OpenAIKeyTestStatusIndicator } from '@/components/providers';
import { CoolingPolicySelect } from '@/components/providers/CoolingPolicySelect';
import { ModelInputList } from '@/components/ui/ModelInputList';
import { hasModelThinkingLevelsClearMarker, hasModelThinkingLevelsEditMarker } from '@/types';

const authState = vi.hoisted(() => ({
  serverVersion: 'v7.2.93' as string | null,
  serverCommit: null as string | null,
}));

vi.mock('@/stores/useAuthStore', () => ({
  useAuthStore: (selector: (state: typeof authState) => unknown) => selector(authState),
}));

const mocks = vi.hoisted(() => ({
  getOpenAIProviders: vi.fn(),
  fetchModelsViaApiCall: vi.fn(),
  updateConfigValue: vi.fn(),
  showNotification: vi.fn(),
  updateOpenAIProvider: vi.fn(),
  createOpenAIProvider: vi.fn(),
  apiCallRequest: vi.fn(),
}));

vi.mock('@/stores', () => ({
  useConfigStore: (selector: (state: unknown) => unknown) =>
    selector({
      config: { openaiCompatibility: [] },
      updateConfigValue: mocks.updateConfigValue,
    }),
  useNotificationStore: () => ({ showNotification: mocks.showNotification }),
}));

vi.mock('@/components/ui/Drawer', () => ({
  Drawer: ({
    open,
    children,
    footer,
  }: {
    open: boolean;
    children: ReactNode;
    footer?: ReactNode;
  }) => (open ? createElement('div', null, children, footer) : null),
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({
    open,
    children,
    footer,
  }: {
    open: boolean;
    children: ReactNode;
    footer?: ReactNode;
  }) => (open ? createElement('div', null, children, footer) : null),
}));

vi.mock('@/services/api', () => ({
  apiCallApi: { request: mocks.apiCallRequest },
  getApiCallErrorDetails: vi.fn(() => ''),
  modelsApi: { fetchModelsViaApiCall: mocks.fetchModelsViaApiCall },
  providersApi: {
    createOpenAIProvider: mocks.createOpenAIProvider,
    getOpenAIProviders: mocks.getOpenAIProviders,
    updateOpenAIProvider: mocks.updateOpenAIProvider,
  },
}));

import { OpenAIEditDrawer } from './OpenAIEditDrawer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const findModelsFetchButton = (root: ReactTestInstance) =>
  root
    .findAllByType('button')
    .find((button) =>
      button.findAllByType('span').some((span) => span.children.join('').includes('/models'))
    );

const findSaveButton = (root: ReactTestInstance) =>
  root
    .findAllByType('button')
    .filter((button) => String(button.props.className ?? '').includes('btn-primary'))
    .slice(-1)[0];

const findInputByLabelSuffix = (root: ReactTestInstance, suffix: string) =>
  root
    .findAllByType('input')
    .find((input) => String(input.props['aria-label'] ?? '').endsWith(suffix));

describe('OpenAIEditDrawer model discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.serverVersion = 'v7.2.93';
    mocks.fetchModelsViaApiCall.mockResolvedValue([]);
    mocks.updateOpenAIProvider.mockResolvedValue(undefined);
    mocks.createOpenAIProvider.mockResolvedValue(undefined);
    mocks.apiCallRequest.mockResolvedValue({ statusCode: 200, body: '{}' });
  });

  it.each([
    'gpt-6.1-terra',
    'gpt-6.1-sol',
    'openai:gpt-5.4',
    'ft:gpt-5-mini:org:custom:id',
    'o3-mini@latest',
  ])('tests %s without a legacy model', async (model) => {
    mocks.getOpenAIProviders.mockResolvedValue([{
      name: 'official-test', baseUrl: 'https://api.openai.com/v1',
      apiKeyEntries: [{ apiKey: 'test-key' }], models: [{ name: model }],
    }]);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />);
    });
    const label = i18n.t('ai_providers.openai_test_single_action');
    const button = renderer.root.findAllByType('button').find((node) =>
      node.findAllByType('span').some((span) => span.children.join('') === label));
    expect(button).toBeDefined();
    await act(async () => { await button?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiCallRequest.mock.calls[0][1]).toEqual({ timeout: 30_000 });
    const body = JSON.parse(mocks.apiCallRequest.mock.calls[0][0].data);
    expect(body).toMatchObject({ model, max_completion_tokens: 128 });
    expect(body).not.toHaveProperty('max_tokens');
    expect(renderer.root.findByType(OpenAIKeyTestStatusIndicator).props.status).toBe('success');
    act(() => renderer.unmount());
  });

  it.each(['gpt-4o', 'gpt-4.1'])('preserves max_tokens: 5 for legacy model %s', async (model) => {
    mocks.getOpenAIProviders.mockResolvedValue([{
      name: 'legacy-test', baseUrl: 'https://api.openai.com/v1',
      apiKeyEntries: [{ apiKey: 'test-key' }], models: [{ name: model }],
    }]);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />);
    });
    const label = i18n.t('ai_providers.openai_test_single_action');
    const button = renderer.root.findAllByType('button').find((node) =>
      node.findAllByType('span').some((span) => span.children.join('') === label));
    expect(button).toBeDefined();
    await act(async () => { await button?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiCallRequest.mock.calls[0][1]).toEqual({ timeout: 30_000 });
    const body = JSON.parse(mocks.apiCallRequest.mock.calls[0][0].data);
    expect(body).toMatchObject({ model, max_tokens: 5 });
    expect(body).not.toHaveProperty('max_completion_tokens');
    expect(renderer.root.findByType(OpenAIKeyTestStatusIndicator).props.status).toBe('success');
    act(() => renderer.unmount());
  });

  it('retries a modern model with max_tokens: 5 when the provider rejects max_completion_tokens', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([{
      name: 'compat-fallback', baseUrl: 'https://compat.example/v1',
      apiKeyEntries: [{ apiKey: 'test-key' }], models: [{ name: 'gpt-6.1-sol' }],
    }]);
    mocks.apiCallRequest
      .mockResolvedValueOnce({
        statusCode: 400,
        hasStatusCode: true,
        header: {},
        body: { error: { message: "Unknown parameter 'max_completion_tokens'" } },
        bodyText: '',
      })
      .mockResolvedValueOnce({ statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />);
    });
    const label = i18n.t('ai_providers.openai_test_single_action');
    const button = renderer.root.findAllByType('button').find((node) =>
      node.findAllByType('span').some((span) => span.children.join('') === label));
    await act(async () => { await button?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mocks.apiCallRequest.mock.calls[0][0].data)).toMatchObject({
      model: 'gpt-6.1-sol',
      max_completion_tokens: 128,
    });
    expect(JSON.parse(mocks.apiCallRequest.mock.calls[1][0].data)).toMatchObject({
      model: 'gpt-6.1-sol',
      max_tokens: 5,
    });
    expect(JSON.parse(mocks.apiCallRequest.mock.calls[1][0].data)).not.toHaveProperty('max_completion_tokens');
    expect(renderer.root.findByType(OpenAIKeyTestStatusIndicator).props.status).toBe('success');
    act(() => renderer.unmount());
  });

  it('tests all configured keys and retries aliased models with 128 completion tokens', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([{
      name: 'official-batch',
      prefix: 'prod',
      baseUrl: 'https://api.openai.com/v1',
      headers: { 'X-Org': 'org-1' },
      apiKeyEntries: [
        { apiKey: 'k1', proxyUrl: 'http://p1:8080' },
        { apiKey: '', authIndex: 'idx-2', proxyUrl: 'socks5://p2:1080' },
      ],
      models: [{ name: 'my-terra', alias: 'fast-terra' }],
    }]);
    mocks.apiCallRequest
      .mockResolvedValueOnce({
        statusCode: 400,
        hasStatusCode: true,
        header: {},
        body: { error: { param: 'max_tokens', code: 'unsupported_parameter', message: 'Use max_completion_tokens instead.' } },
        bodyText: '',
      })
      .mockResolvedValueOnce({
        statusCode: 400,
        hasStatusCode: true,
        header: {},
        body: { error: { param: 'max_tokens', code: 'unsupported_parameter', message: 'Use max_completion_tokens instead.' } },
        bodyText: '',
      })
      .mockResolvedValue({ statusCode: 200, hasStatusCode: true, header: {}, body: {}, bodyText: '{}' });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />);
    });
    const label = i18n.t('ai_providers.openai_test_all_action');
    const button = renderer.root.findAllByType('button').find((node) =>
      node.findAllByType('span').some((span) => span.children.join('') === label));
    expect(button).toBeDefined();
    await act(async () => { await button?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(4);
    expect(JSON.parse(mocks.apiCallRequest.mock.calls[0][0].data)).toMatchObject({ model: 'my-terra', max_tokens: 5 });
    expect(JSON.parse(mocks.apiCallRequest.mock.calls[2][0].data)).toMatchObject({ model: 'my-terra', max_completion_tokens: 128 });
    expect(mocks.apiCallRequest.mock.calls[2][0]).toMatchObject({
      proxyUrl: 'http://p1:8080',
      header: { 'Content-Type': 'application/json', 'X-Org': 'org-1', Authorization: 'Bearer k1' },
    });
    expect(mocks.apiCallRequest.mock.calls[2][1]).toEqual({ timeout: 30_000 });
    expect(mocks.apiCallRequest.mock.calls[3][0]).toMatchObject({
      authIndex: 'idx-2',
      proxyUrl: 'socks5://p2:1080',
      header: { 'Content-Type': 'application/json', 'X-Org': 'org-1' },
    });
    expect(mocks.apiCallRequest.mock.calls[3][1]).toEqual({ timeout: 30_000 });
    expect(renderer.root.findByProps({ className: 'status-badge success' })).toBeDefined();
    act(() => renderer.unmount());
  });

  it('does not retry forbidden HTTP 401, unsupported_value, or timeout errors', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([{
      name: 'error-cases', baseUrl: 'https://api.openai.com/v1',
      apiKeyEntries: [{ apiKey: 'test-key' }], models: [{ name: 'gpt-5.4' }],
    }]);
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />);
    });
    const label = i18n.t('ai_providers.openai_test_single_action');
    const getButton = () => renderer.root.findAllByType('button').find((node) =>
      node.findAllByType('span').some((span) => span.children.join('') === label));

    mocks.apiCallRequest.mockResolvedValueOnce({
      statusCode: 401,
      hasStatusCode: true,
      header: {},
      body: { error: { message: 'max_completion_tokens not supported' } },
      bodyText: '',
    });
    await act(async () => { await getButton()?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByType(OpenAIKeyTestStatusIndicator).props.status).toBe('error');

    mocks.apiCallRequest.mockClear();
    mocks.apiCallRequest.mockResolvedValueOnce({
      statusCode: 400,
      hasStatusCode: true,
      header: {},
      body: { error: { param: 'max_completion_tokens', code: 'unsupported_value', message: 'Unsupported value' } },
      bodyText: '',
    });
    await act(async () => { await getButton()?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByType(OpenAIKeyTestStatusIndicator).props.status).toBe('error');

    mocks.apiCallRequest.mockClear();
    mocks.apiCallRequest.mockRejectedValueOnce(new Error('timeout'));
    await act(async () => { await getButton()?.props.onClick(); });
    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByType(OpenAIKeyTestStatusIndicator).props.status).toBe('error');

    act(() => renderer.unmount());
  });

  it('tests and saves an OpenAI-compatible provider without an API key', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([{
      name: 'local-anonymous',
      baseUrl: 'http://localhost:11434/v1',
      apiKeyEntries: [],
      models: [{ name: 'local-model' }],
    }]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const testLabel = i18n.t('ai_providers.openai_test_single_action');
    const testButton = renderer!.root.findAllByType('button').find((button) =>
      button.findAllByType('span').some((span) => span.children.join('') === testLabel)
    );
    expect(testButton).toBeDefined();
    expect(testButton?.props.disabled).not.toBe(true);
    await act(async () => {
      await testButton?.props.onClick();
    });

    expect(mocks.apiCallRequest).toHaveBeenCalledTimes(1);
    const request = mocks.apiCallRequest.mock.calls[0][0] as {
      authIndex?: string;
      header?: Record<string, string>;
    };
    expect(request.header).toEqual({ 'Content-Type': 'application/json' });
    expect(request.authIndex).toBeUndefined();

    mocks.apiCallRequest.mockClear();
    const testAllLabel = i18n.t('ai_providers.openai_test_all_action');
    const testAllButton = renderer!.root.findAllByType('button').find((button) =>
      button.findAllByType('span').some((span) => span.children.join('') === testAllLabel)
    );
    expect(testAllButton).toBeDefined();
    expect(testAllButton?.props.disabled).not.toBe(true);
    await act(async () => {
      await testAllButton?.props.onClick();
    });
    expect(mocks.apiCallRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        authIndex: undefined,
        proxyUrl: undefined,
        header: { 'Content-Type': 'application/json' },
      }),
      { timeout: 30_000 }
    );

    await act(async () => {
      await findSaveButton(renderer!.root)?.props.onClick();
    });
    expect(mocks.updateOpenAIProvider).toHaveBeenCalledWith(
      'local-anonymous', 0, expect.objectContaining({ apiKeyEntries: [] })
    );
    act(() => renderer!.unmount());
  });

  it('tests and discovers models for an indexed keyless proxy without Authorization', async () => {
    mocks.getOpenAIProviders.mockResolvedValueOnce([{
      name: 'keyless-proxy',
      baseUrl: 'https://model.example/v1',
      apiKeyEntries: [{
        apiKey: '',
        authIndex: 'cpa-keyless-index',
        proxyUrl: 'socks5://proxy.example:1080',
      }],
      models: [{ name: 'local-model' }],
    }]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const keyLabel = i18n.t('ai_providers.openai_test_single_action');
    const singleTestButton = renderer!.root.findAllByType('button').find((button) =>
      button.findAllByType('span').some((span) => span.children.join('') === keyLabel)
    );
    expect(singleTestButton?.props.disabled).toBe(false);
    await act(async () => {
      await singleTestButton?.props.onClick();
    });

    expect(mocks.apiCallRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        authIndex: 'cpa-keyless-index',
        proxyUrl: 'socks5://proxy.example:1080',
        header: { 'Content-Type': 'application/json' },
      }),
      expect.anything()
    );

    await act(async () => {
      findModelsFetchButton(renderer!.root)?.props.onClick();
    });
    expect(mocks.fetchModelsViaApiCall).toHaveBeenCalledWith(
      'https://model.example/v1',
      undefined,
      {},
      'cpa-keyless-index',
      'socks5://proxy.example:1080',
      true
    );

    act(() => renderer!.unmount());
  });

  it('drops a stale auth-index when a keyless entry is changed to a real API key', async () => {
    mocks.getOpenAIProviders.mockResolvedValueOnce([{
      name: 'keyless-to-keyed',
      baseUrl: 'https://model.example/v1',
      apiKeyEntries: [{
        apiKey: '',
        authIndex: 'old-keyless-index',
        proxyUrl: 'socks5://proxy.example:1080',
      }],
      models: [{ name: 'local-model' }],
    }]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const keyInput = renderer!.root.findAllByType('input').find(
      (input) => input.props.placeholder === i18n.t('ai_providers.openai_key_placeholder')
    );
    expect(keyInput).toBeDefined();
    act(() => {
      keyInput!.props.onChange({ target: { value: 'new-real-key' } });
    });

    const keyLabel = i18n.t('ai_providers.openai_test_single_action');
    const testButton = renderer!.root.findAllByType('button').find((button) =>
      button.findAllByType('span').some((span) => span.children.join('') === keyLabel)
    );
    await act(async () => {
      await testButton?.props.onClick();
    });

    expect(mocks.apiCallRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        authIndex: undefined,
        proxyUrl: 'socks5://proxy.example:1080',
        header: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer new-real-key',
        },
      }),
      expect.anything()
    );

    act(() => renderer!.unmount());
  });

  it('does not stay dirty when the API key is changed and restored after auth-index invalidation', async () => {
    const onClose = vi.fn();
    const confirmMock = vi.fn(() => true);
    vi.stubGlobal('window', { confirm: confirmMock });
    mocks.getOpenAIProviders.mockResolvedValueOnce([{
      name: 'restore-key',
      baseUrl: 'https://model.example/v1',
      apiKeyEntries: [{
        apiKey: 'original-key',
        authIndex: 'server-runtime-index',
      }],
      models: [{ name: 'local-model' }],
    }]);

    let renderer: ReactTestRenderer;
    try {
      await act(async () => {
        renderer = create(
          <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={onClose} onSaved={vi.fn()} />
        );
      });

      const findKeyInput = () => renderer!.root.findAllByType('input').find(
        (input) => input.props.placeholder === i18n.t('ai_providers.openai_key_placeholder')
      );
      act(() => {
        findKeyInput()!.props.onChange({ target: { value: 'changed-key' } });
      });
      act(() => {
        findKeyInput()!.props.onChange({ target: { value: 'original-key' } });
      });

      const cancelLabel = i18n.t('common.cancel');
      const cancelButton = renderer!.root.findAllByType('button').find((button) =>
        button.findAllByType('span').some((span) => span.children.join('') === cancelLabel)
      );
      expect(cancelButton).toBeDefined();
      act(() => {
        cancelButton!.props.onClick();
      });

      expect(confirmMock).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
      act(() => renderer!.unmount());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('disables testing an empty placeholder when another key is configured', async () => {
    mocks.getOpenAIProviders.mockResolvedValueOnce([{
      name: 'mixed',
      baseUrl: 'https://model.example/v1',
      apiKeyEntries: [{ apiKey: 'actual-key' }, { apiKey: '' }],
      models: [{ name: 'local-model' }],
    }]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const keyLabel = i18n.t('ai_providers.openai_test_single_action');
    const buttons = renderer!.root.findAllByType('button').filter((button) =>
      button.findAllByType('span').some((span) => span.children.join('') === keyLabel)
    );
    expect(buttons).toHaveLength(2);
    expect(buttons[0].props.disabled).toBe(false);
    expect(buttons[1].props.disabled).toBe(true);
    act(() => renderer!.unmount());
  });

  it('prefers a real API key for model discovery over an earlier keyless proxy entry', async () => {
    mocks.getOpenAIProviders.mockResolvedValueOnce([
      {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [
          {
            apiKey: '',
            authIndex: 'auth-keyless',
            proxyUrl: 'socks5://keyless-proxy.example:1080',
          },
          {
            apiKey: 'second-key',
            authIndex: 'auth-second',
            proxyUrl: 'socks5://proxy.example:1080',
          },
        ],
        models: [],
      },
    ]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const fetchButton = findModelsFetchButton(renderer!.root);
    expect(fetchButton).toBeDefined();

    await act(async () => {
      fetchButton!.props.onClick();
    });

    expect(mocks.fetchModelsViaApiCall).toHaveBeenCalledWith(
      'https://api.example.com/v1',
      'second-key',
      {},
      'auth-second',
      'socks5://proxy.example:1080',
      false
    );

    act(() => renderer!.unmount());
  });

  it.each([
    [true, 'enabled', false],
    [true, 'inherit', null],
  ] as const)(
    'saves cooling %j -> %s as disable-cooling %j',
    async (initialOverride, nextPolicy, expectedOverride) => {
      const provider = {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [{ apiKey: 'openai-key' }],
        models: [],
        disableCooling: initialOverride,
      };
      mocks.getOpenAIProviders.mockResolvedValue([provider]);
      const onSaved = vi.fn();
      let renderer: ReactTestRenderer;
      await act(async () => {
        renderer = create(
          <OpenAIEditDrawer
            open
            editIndex={0}
            disabled={false}
            onClose={vi.fn()}
            onSaved={onSaved}
          />
        );
      });

      act(() => renderer!.root.findByType(CoolingPolicySelect).props.onChange(nextPolicy));
      const saveButton = findSaveButton(renderer!.root);
      expect(saveButton?.props.disabled).not.toBe(true);

      await act(async () => {
        await saveButton?.props.onClick();
      });

      expect(mocks.updateOpenAIProvider).toHaveBeenCalledWith(
        'openai-example',
        0,
        expect.objectContaining({ disableCooling: expectedOverride })
      );
      expect(onSaved).toHaveBeenCalledTimes(1);

      act(() => renderer!.unmount());
    }
  );

  it('saves thinking levels and preserves the rest of the thinking object', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([
      {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [{ apiKey: 'openai-key' }],
        models: [
          {
            name: 'thinking-model',
            thinking: { levels: ['low'], 'future-option': { enabled: true } },
          },
        ],
      },
    ]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const maxLevel = findInputByLabelSuffix(renderer!.root, ' max');
    act(() => {
      maxLevel?.props.onChange({ target: { checked: true } });
    });

    const saveButton = findSaveButton(renderer!.root);
    expect(saveButton?.props.disabled).not.toBe(true);
    await act(async () => {
      await saveButton?.props.onClick();
    });

    expect(mocks.updateOpenAIProvider).toHaveBeenCalledWith(
      'openai-example',
      0,
      expect.objectContaining({
        models: [
          {
            name: 'thinking-model',
            thinking: { levels: ['low', 'max'], 'future-option': { enabled: true } },
          },
        ],
      })
    );

    act(() => renderer!.unmount());
  });

  it('clears only thinking levels and cleans the committed fallback after readback failure', async () => {
    const provider = {
      name: 'openai-example',
      baseUrl: 'https://api.example.com/v1',
      apiKeyEntries: [{ apiKey: 'openai-key' }],
      models: [
        {
          name: 'thinking-model',
          thinking: { levels: ['high'], 'future-option': { enabled: true } },
        },
      ],
    };
    mocks.getOpenAIProviders
      .mockResolvedValueOnce([provider])
      .mockRejectedValueOnce(new Error('readback failed'));

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    act(() => {
      findInputByLabelSuffix(
        renderer!.root,
        i18n.t('ai_providers.thinking_default_label')
      )?.props.onChange();
    });

    const saveButton = findSaveButton(renderer!.root);
    await act(async () => {
      await saveButton?.props.onClick();
    });

    const mutationPayload = mocks.updateOpenAIProvider.mock.calls[0]?.[2] as {
      models?: Array<{ thinking?: Record<string, unknown> }>;
    };
    const mutationModel = mutationPayload.models?.[0];
    expect(hasModelThinkingLevelsClearMarker(mutationModel)).toBe(true);
    expect(mutationModel?.thinking).toEqual({ 'future-option': { enabled: true } });

    const lastUpdate = mocks.updateConfigValue.mock.calls.slice(-1)[0];
    const committedFallback = lastUpdate?.[1] as Array<{
      models?: Array<{ thinking?: Record<string, unknown> }>;
    }>;
    const committedModel = committedFallback[0]?.models?.[0];
    expect(hasModelThinkingLevelsClearMarker(committedModel)).toBe(false);
    expect(committedModel?.thinking).toEqual({ 'future-option': { enabled: true } });
    expect(committedModel?.thinking?.levels).toBeUndefined();

    act(() => renderer!.unmount());
  });

  it('materializes edited Thinking aliases in the committed fallback after readback failure', async () => {
    const provider = {
      name: 'openai-example',
      baseUrl: 'https://api.example.com/v1',
      apiKeyEntries: [{ apiKey: 'openai-key' }],
      models: [
        {
          name: 'thinking-model',
          thinking: {
            levels: ['low'],
            zero_allowed: true,
            'future-option': { enabled: true },
          },
        },
      ],
    };
    mocks.getOpenAIProviders
      .mockResolvedValueOnce([provider])
      .mockRejectedValueOnce(new Error('readback failed'));

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    const noneLevel = findInputByLabelSuffix(renderer!.root, ' none');
    expect(noneLevel?.props.checked).toBe(true);
    act(() => {
      noneLevel?.props.onChange({ target: { checked: false } });
    });

    const saveButton = findSaveButton(renderer!.root);
    await act(async () => {
      await saveButton?.props.onClick();
    });

    const mutationPayload = mocks.updateOpenAIProvider.mock.calls[0]?.[2] as {
      models?: Array<{ thinking?: Record<string, unknown> }>;
    };
    const mutationModel = mutationPayload.models?.[0];
    expect(hasModelThinkingLevelsEditMarker(mutationModel)).toBe(true);
    expect(mutationModel?.thinking).toEqual({
      levels: ['low'],
      zero_allowed: true,
      'future-option': { enabled: true },
    });

    const lastUpdate = mocks.updateConfigValue.mock.calls.slice(-1)[0];
    const committedFallback = lastUpdate?.[1] as Array<{
      models?: Array<{ thinking?: Record<string, unknown> }>;
    }>;
    const committedModel = committedFallback[0]?.models?.[0];
    expect(hasModelThinkingLevelsEditMarker(committedModel)).toBe(false);
    expect(hasModelThinkingLevelsClearMarker(committedModel)).toBe(false);
    expect(committedModel?.thinking).toEqual({
      levels: ['low'],
      'future-option': { enabled: true },
    });
    expect(committedModel?.thinking?.zero_allowed).toBeUndefined();

    const modelList = renderer!.root.findByType(ModelInputList);
    const committedEntry = modelList.props.entries[0] as {
      thinking?: Record<string, unknown>;
    };
    expect(hasModelThinkingLevelsEditMarker(committedEntry)).toBe(false);
    expect(committedEntry.thinking).toEqual({
      levels: ['low'],
      'future-option': { enabled: true },
    });
    expect(committedEntry.thinking?.zero_allowed).toBeUndefined();

    act(() => renderer!.unmount());
  });

  it('normalizes equivalent known thinking levels before saving', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([
      {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [{ apiKey: 'openai-key' }],
        models: [{ name: 'thinking-model', thinking: { levels: ['HIGH'] } }],
      },
    ]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    expect(findInputByLabelSuffix(renderer!.root, ' high')?.props.checked).toBe(true);
    act(() => {
      findInputByLabelSuffix(renderer!.root, ' max')?.props.onChange({
        target: { checked: true },
      });
    });

    const saveButton = findSaveButton(renderer!.root);
    await act(async () => {
      await saveButton?.props.onClick();
    });

    expect(mocks.updateOpenAIProvider).toHaveBeenCalledWith(
      'openai-example',
      0,
      expect.objectContaining({
        models: [{ name: 'thinking-model', thinking: { levels: ['high', 'max'] } }],
      })
    );

    act(() => renderer!.unmount());
  });

  it('blocks saving a custom model with no thinking levels', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([
      {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [{ apiKey: 'openai-key' }],
        models: [{ name: 'thinking-model' }],
      },
    ]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    act(() => {
      findInputByLabelSuffix(
        renderer!.root,
        i18n.t('ai_providers.thinking_custom_label')
      )?.props.onChange();
    });

    expect(renderer!.root.findByProps({ role: 'alert' }).children.join('')).toContain(
      i18n.t('ai_providers.thinking_required_error')
    );
    const saveButton = findSaveButton(renderer!.root);
    expect(saveButton?.props.disabled).toBe(true);
    await act(async () => {
      await saveButton?.props.onClick();
    });
    expect(mocks.updateOpenAIProvider).not.toHaveBeenCalled();

    act(() => renderer!.unmount());
  });

  it('moves the CPA proxy compatibility message into a focusable tooltip', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([
      {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [{ apiKey: 'openai-key' }],
        models: [],
      },
    ]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    expect(
      renderer!.root
        .findAllByProps({ className: 'hint' })
        .some((node) => node.children.join('').includes('CPA v7.2.130'))
    ).toBe(false);
    const tooltipTrigger = renderer!.root.findAllByProps({
      'data-info-tooltip-trigger': 'true',
    })[0];
    expect(tooltipTrigger.props.tabIndex).not.toBe(-1);

    act(() => {
      tooltipTrigger.props.onFocus();
    });
    const tooltip = renderer!.root.findByProps({ role: 'tooltip' });
    expect(tooltip.children.join('')).toContain('CPA v7.2.130');

    act(() => renderer!.unmount());
  });

  it('adds discovered models without opting them into thinking levels', async () => {
    mocks.getOpenAIProviders.mockResolvedValue([
      {
        name: 'openai-example',
        baseUrl: 'https://api.example.com/v1',
        apiKeyEntries: [{ apiKey: 'openai-key' }],
        models: [],
      },
    ]);
    mocks.fetchModelsViaApiCall.mockResolvedValue([{ name: 'new-model' }]);

    let renderer: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <OpenAIEditDrawer open editIndex={0} disabled={false} onClose={vi.fn()} onSaved={vi.fn()} />
      );
    });

    await act(async () => {
      findModelsFetchButton(renderer!.root)!.props.onClick();
    });
    const discoveredModel = renderer!.root.findByProps({ 'aria-label': 'new-model' });
    act(() => {
      discoveredModel.props.onChange({ target: { checked: true } });
    });

    const applyLabel = i18n.t('ai_providers.openai_models_fetch_apply');
    const applyButton = renderer!.root
      .findAllByType('button')
      .find((button) =>
        button.findAllByType('span').some((span) => span.children.join('') === applyLabel)
      );
    expect(applyButton).toBeDefined();
    expect(applyButton?.props.disabled).not.toBe(true);
    await act(async () => {
      applyButton?.props.onClick();
    });

    const modelList = renderer!.root.findByType(ModelInputList);
    expect(modelList.props.entries).toEqual([{ name: 'new-model', alias: '' }]);

    act(() => renderer!.unmount());
  });
});
