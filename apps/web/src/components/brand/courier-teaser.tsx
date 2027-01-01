import { Bike } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The small "courier on the way" card laid over photos on the home page and the
 * sign-in page. It shows, at a glance, what Dashly does best: live tracking.
 */
export function CourierTeaser({
  minutes,
  progress,
  className,
}: {
  minutes: number;
  /** How far along the ride is, from 0 to 1. Leave out to hide the bar. */
  progress?: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn('rounded-sheet bg-surface p-3 pr-4 text-ink shadow-float', className)}
    >
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-strong text-white">
          <Bike className="size-5 stroke-[2]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">Arben is {minutes} min away</span>
          <span className="flex items-center gap-1.5 text-xs text-ink-muted">
            <span className="size-1.5 animate-pulse-dot rounded-full bg-brand" />
            Qebaptore te Sheshi → Ulpiana
          </span>
        </span>
      </div>
      {progress !== undefined ? (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-sunken">
          <div
            className="h-full rounded-full bg-brand"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}
