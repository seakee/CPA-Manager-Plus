import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_VISUAL_VALUES, type VisualConfigValues } from '@/types/visualConfig';
import { VisualConfigEditor } from './VisualConfigEditor';

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

vi.mock('@/hooks/useMediaQuery', () => ({
  useMediaQuery: () => false,
}));

vi.mock('@/components/common/PageTransitionLayer', () => ({
  usePageTransitionLayer: () => null,
}));

vi.mock('./VisualConfigEditorBlocks', () => ({
  ApiKeysCardEditor: () => null,
  PayloadFilterRulesEditor: () => null,
  PayloadRulesEditor: () => null,
  PluginStoreAuthEditor: () => null,
  StringListEditor: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALLOW_REMOTE_LABEL = 'config_management.visual.sections.remote.allow_remote';
const ALLOW_REMOTE_DESC = 'config_management.visual.sections.remote.allow_remote_desc';
const ALLOW_REMOTE_LOCKED_DESC =
  'config_management.visual.sections.remote.allow_remote_locked_desc';

const apiKeyEditorProps = {
  onPersistApiKeyMutation: async () => [],
  onRefreshApiKeys: async () => [],
  onApiKeyOperationStart: () => undefined,
  onApiKeyOperationEnd: () => undefined,
};

const findAllowRemoteToggle = (root: ReactTestInstance) =>
  root
    .findAllByType('input')
    .find((input) => input.props['aria-label'] === ALLOW_REMOTE_LABEL);

const hasTextNode = (root: ReactTestInstance, expectedText: string) =>
  root.findAll(
    (node) => typeof node.children?.[0] === 'string' && node.children.includes(expectedText)
  ).length > 0;

const renderEditor = (
  onChange: (values: Partial<VisualConfigValues>) => void,
  options: { lockAllowRemote?: boolean; overrides?: Partial<VisualConfigValues> } = {}
) => {
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(
      <VisualConfigEditor
        {...apiKeyEditorProps}
        lockAllowRemote={options.lockAllowRemote}
        values={{
          ...DEFAULT_VISUAL_VALUES,
          rmAllowRemote: true,
          ...options.overrides,
        }}
        onChange={onChange}
      />
    );
  });
  return renderer!;
};

describe('VisualConfigEditor allow-remote lockout guard', () => {
  it('allows toggling allow-remote by default in CPA panel or loopback setups', () => {
    const onChange = vi.fn();
    const renderer = renderEditor(onChange);

    const toggle = findAllowRemoteToggle(renderer.root);
    expect(toggle).toBeDefined();
    expect(toggle?.props.checked).toBe(true);
    expect(toggle?.props.disabled).toBe(false);
    expect(hasTextNode(renderer.root, ALLOW_REMOTE_DESC)).toBe(true);

    act(() => toggle?.props.onChange({ target: { checked: false } }));
    expect(onChange).toHaveBeenCalledWith({ rmAllowRemote: false });

    act(() => renderer.unmount());
  });

  it('locks allow-remote to true when Manager Server uses a non-loopback upstream', () => {
    const onChange = vi.fn();
    const renderer = renderEditor(onChange, {
      lockAllowRemote: true,
      overrides: { rmAllowRemote: false },
    });

    const toggle = findAllowRemoteToggle(renderer.root);
    expect(toggle).toBeDefined();
    expect(toggle?.props.checked).toBe(true);
    expect(toggle?.props.disabled).toBe(true);
    expect(hasTextNode(renderer.root, ALLOW_REMOTE_LOCKED_DESC)).toBe(true);

    act(() => toggle?.props.onChange({ target: { checked: false } }));
    expect(onChange).not.toHaveBeenCalled();

    act(() => renderer.unmount());
  });
});
