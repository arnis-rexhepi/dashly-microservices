import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PRICE_LEVELS, type PriceLevel as Level } from '@/lib/restaurants';

const ratingCount = new Intl.NumberFormat('en-GB');

/** "4.7 (1,842)" with a star. */
export function Rating({
  rating,
  count,
  className,
}: {
  rating: number;
  count: number;
  className?: string;
}) {
  if (count === 0) return <span className={cn('text-ink-muted', className)}>New</span>;
  return (
    <span className={cn('inline-flex items-center gap-1 tabular-nums', className)}>
      <Star className="size-3.5 fill-ink stroke-ink" aria-hidden="true" />
      <span className="font-semibold text-ink">{rating.toFixed(1)}</span>
      <span className="text-ink-muted">({ratingCount.format(count)})</span>
      <span className="sr-only">
        rated {rating.toFixed(1)} out of 5 by {count} people
      </span>
    </span>
  );
}

/** "€€" with the unused euro signs faded, and the meaning for screen readers. */
export function PriceLevel({ level, className }: { level: Level; className?: string }) {
  const { symbol, hint } = PRICE_LEVELS[level];
  return (
    <span className={className} title={hint}>
      <span aria-hidden="true">{symbol}</span>
      <span className="sr-only">
        Price level {symbol.length} of 3. {hint}.
      </span>
    </span>
  );
}

/** A thin dot that separates items in a meta line. */
export function MetaDot() {
  return <span aria-hidden="true" className="size-0.75 rounded-full bg-ink-faint" />;
}
