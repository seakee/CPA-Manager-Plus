import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CopyableText } from './CopyableText';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-US' },
  }),
}));

const readText = (value: unknown): string => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(readText).join('');
  if (value && typeof value === 'object' && 'children' in value) {
    return readText(value.children);
  }
  return '';
};

describe('CopyableText', () => {
  const mountedRenderers = new Set<ReactTestRenderer>();

  const mount = async (element: ReactElement): Promise<ReactTestRenderer> => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(element);
    });
    mountedRenderers.add(renderer);
    return renderer;
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await act(async () => {
      mountedRenderers.forEach((renderer) => renderer.unmount());
    });
    mountedRenderers.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('copies via navigator.clipboard.writeText when available and shows checkmark feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const renderer = await mount(<CopyableText value="req-short" copyValue="req-full-value" />);
    const button = renderer.root.findByType('button');

    await act(async () => {
      await button.props.onClick();
    });

    expect(writeText).toHaveBeenCalledExactlyOnceWith('req-full-value');
    expect(readText(renderer.toJSON())).toContain('✓');
  });

  it('falls back to document.execCommand when navigator.clipboard is unavailable and shows feedback only when copy succeeds', async () => {
    const execCommand = vi.fn(() => true);
    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
      remove: vi.fn(),
    };
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {
      createElement: vi.fn(() => textarea),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
      execCommand,
    });

    const renderer = await mount(<CopyableText value="trace-id-123" />);
    const button = renderer.root.findByType('button');

    await act(async () => {
      await button.props.onClick();
    });

    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(textarea.value).toBe('trace-id-123');
    expect(readText(renderer.toJSON())).toContain('✓');

    execCommand.mockReturnValueOnce(false);
    await act(async () => {
      await button.props.onClick();
    });

    expect(execCommand).toHaveBeenCalledTimes(2);
    expect(readText(renderer.toJSON())).not.toContain('✓');
  });

  it('clears feedback timer cleanly on unmount', async () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    vi.stubGlobal('navigator', {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    const renderer = await mount(<CopyableText value="id-unmount" />);
    await act(async () => {
      await renderer.root.findByType('button').props.onClick();
    });
    expect(readText(renderer.toJSON())).toContain('✓');

    await act(async () => {
      renderer.unmount();
    });
    mountedRenderers.delete(renderer);
    expect(clearTimeoutSpy).toHaveBeenCalled();
  });
});
