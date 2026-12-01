import type { ChangeEvent, ReactNode } from 'react';
import styles from './ToggleSwitch.module.scss';

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  labelPosition?: 'left' | 'right';
  size?: 'sm' | 'md';
  className?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  ariaLabel,
  disabled = false,
  labelPosition = 'right',
  size = 'md',
  className: extraClassName,
}: ToggleSwitchProps) {
  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(event.target.checked);
  };

  const className = [
    styles.root,
    size === 'sm' ? styles.sizeSm : '',
    labelPosition === 'left' ? styles.labelLeft : '',
    disabled ? styles.disabled : '',
    extraClassName ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <label
      className={className}
      data-checked={checked ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={handleChange}
        disabled={disabled}
        aria-label={ariaLabel}
      />
      <span className={styles.track}>
        <span className={styles.thumb} />
      </span>
      {label && <span className={styles.label}>{label}</span>}
    </label>
  );
}
