import {
  MetricSummaryCard,
  MetricSummaryGrid,
  type MetricSummaryCardProps,
  type MetricSummaryDensity,
} from '@/components/common/MetricSummaryCard';
import { ModelPriceAttentionLink } from '@/features/model-price-attention';
import type { UsageSummaryCard } from '../usageAnalyticsPresentation';
import styles from '../UsageAnalyticsPage.module.scss';

const resolveSummaryColumns = (count: number) => Math.max(Math.min(count, 8), 1);

const resolveSummaryCardProps = ({
  showModelPriceAttention,
  headerAccessory,
  ...card
}: UsageSummaryCard): MetricSummaryCardProps => ({
  ...card,
  headerAccessory:
    headerAccessory ??
    (showModelPriceAttention ? <ModelPriceAttentionLink variant="inline" /> : undefined),
});

export function UsageSummaryCardView(card: UsageSummaryCard) {
  return <MetricSummaryCard {...resolveSummaryCardProps(card)} />;
}

export function UsageSummaryGrid({
  cards,
  density = 'default',
  columns,
}: {
  cards: UsageSummaryCard[];
  density?: MetricSummaryDensity;
  columns?: number;
}) {
  return (
    <MetricSummaryGrid
      cards={cards.map(resolveSummaryCardProps)}
      density={density}
      columns={columns}
    />
  );
}

export function UsageSummarySection({ cards }: { cards: UsageSummaryCard[] }) {
  return (
    <section className={styles.usageSummarySection}>
      <UsageSummaryGrid cards={cards} columns={resolveSummaryColumns(cards.length)} />
    </section>
  );
}
