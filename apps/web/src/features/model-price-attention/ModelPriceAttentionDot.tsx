import styles from './ModelPriceAttention.module.scss';

export interface ModelPriceAttentionDotProps {
  className?: string;
}

export function ModelPriceAttentionDot({ className }: ModelPriceAttentionDotProps) {
  return (
    <span
      className={className ? `${styles.attentionDot} ${className}` : styles.attentionDot}
      aria-hidden="true"
      data-testid="model-price-attention-dot"
    />
  );
}
