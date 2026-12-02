/**
 * CopyableText
 * 长 ID / 文件名 / 追踪号等"需要复制的不可变文本"用此组件包裹,点击即复制。
 *
 * 设计目标:
 *   - 视觉: 等宽字体,小尺寸,带左侧副本图标
 *   - 触屏: 仍可点击(button),会触觉反馈
 *   - a11y: button role,带 aria-label 解释复制动作
 */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCopy } from '@/components/ui/icons';
import { copyToClipboard } from '@/utils/clipboard';
import styles from './CopyableText.module.scss';

function scheduleTimer(callback: () => void, delayMs: number): number {
  const setTimer =
    typeof window !== 'undefined' && typeof window.setTimeout === 'function'
      ? window.setTimeout.bind(window)
      : globalThis.setTimeout.bind(globalThis);
  return Number(setTimer(callback, delayMs));
}

function clearTimer(id: number) {
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
    window.clearTimeout(id);
  } else {
    globalThis.clearTimeout(id);
  }
}

interface CopyableTextProps {
  value: string;
  /** 复制的 fallback;留空时复制 value */
  copyValue?: string;
  /** 自定义 aria-label;留空时使用 "复制 {value}" */
  ariaLabel?: string;
  /** 复制成功后是否显示 ✓ 反馈 (默认 1.6s) */
  showFeedback?: boolean;
  className?: string;
}

export const CopyableText = ({
  value,
  copyValue,
  ariaLabel,
  showFeedback = true,
  className,
}: CopyableTextProps): JSX.Element => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const copySeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        clearTimer(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleClick = useCallback(async () => {
    const text = copyValue ?? value;
    if (!text) return;
    const seq = ++copySeqRef.current;
    const ok = await copyToClipboard(text);
    if (!mountedRef.current || seq !== copySeqRef.current) return;
    if (!ok) {
      if (copyTimerRef.current !== null) {
        clearTimer(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopied(false);
      return;
    }
    if (showFeedback) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimer(copyTimerRef.current);
      }
      copyTimerRef.current = scheduleTimer(() => {
        copyTimerRef.current = null;
        if (mountedRef.current && seq === copySeqRef.current) {
          setCopied(false);
        }
      }, 1600);
    }
  }, [value, copyValue, showFeedback]);

  return (
    <button
      type="button"
      className={[styles.button, className].filter(Boolean).join(' ')}
      onClick={handleClick}
      aria-label={ariaLabel ?? t('common.copy_value', { defaultValue: '复制', value })}
      title={value}
    >
      <span className={styles.text}>{value}</span>
      <span className={styles.icon} aria-hidden="true">
        {copied ? '✓' : <IconCopy size={12} />}
      </span>
    </button>
  );
};
