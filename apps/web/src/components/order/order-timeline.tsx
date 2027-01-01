import { Check, X } from 'lucide-react';
import type { Order } from '@/lib/api/types';
import { formatClock } from '@/lib/format/time';
import { buildTimeline } from '@/lib/orders/status';
import { cn } from '@/lib/utils';

/** The order's journey as a vertical list: done steps, the current one, and what is ahead. */
export function OrderTimeline({
  order,
}: {
  order: Pick<Order, 'status' | 'timeline' | 'cancellationReason' | 'refundStatus'>;
}) {
  const entries = buildTimeline(order);
  return (
    <ol className="relative" aria-label="Order progress">
      {entries.map((entry, index) => {
        const last = index === entries.length - 1;
        return (
          <li
            key={entry.step}
            className="relative flex gap-4 pb-5 last:pb-0"
            aria-current={entry.state === 'current' ? 'step' : undefined}
          >
            {!last ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute top-6 -bottom-2 left-3 w-px -translate-x-1/2',
                  entry.state === 'done' ? 'bg-ink' : 'bg-hairline-strong',
                )}
              />
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                'relative z-10 mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border',
                entry.state === 'done' && 'border-ink bg-ink text-white',
                entry.state === 'current' && 'animate-pulse-dot border-brand bg-brand-soft',
                entry.state === 'upcoming' && 'border-hairline-strong bg-surface',
                entry.state === 'failed' && 'border-danger bg-danger text-white',
              )}
            >
              {entry.state === 'done' ? <Check className="size-3 stroke-[2.5]" /> : null}
              {entry.state === 'failed' ? <X className="size-3 stroke-[2.5]" /> : null}
              {entry.state === 'current' ? <span className="size-2 rounded-full bg-brand" /> : null}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <p
                  className={cn(
                    'text-sm font-semibold',
                    entry.state === 'upcoming' && 'text-ink-faint',
                    entry.state === 'failed' && 'text-danger',
                  )}
                >
                  {entry.label}
                  <span className="sr-only">
                    {entry.state === 'done'
                      ? ', done'
                      : entry.state === 'current'
                        ? ', in progress'
                        : ''}
                  </span>
                </p>
                {entry.at ? (
                  <time dateTime={entry.at} className="text-xs text-ink-muted tabular-nums">
                    {formatClock(entry.at)}
                  </time>
                ) : null}
              </div>
              {entry.state !== 'upcoming' ? (
                <p className="mt-0.5 text-caption text-ink-muted">{entry.hint}</p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
