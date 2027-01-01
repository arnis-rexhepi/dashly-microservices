import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from './skeleton';

/**
 * A number with its label, such as "Orders today 42". `boxed` puts it in a card
 * for dashboards; without it, it sits inline in a header or panel. A boxed stat
 * fills its grid cell, so a row of cards always has one height even when only
 * some of them have a note.
 */
export function Stat({
  label,
  value,
  note,
  tone = 'default',
  boxed = false,
  loading = false,
  className,
}: {
  label: string;
  /** Leave empty while loading; `loading` shows a placeholder instead. */
  value: ReactNode;
  note?: ReactNode;
  tone?: 'default' | 'danger';
  boxed?: boolean;
  loading?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        boxed && 'h-full rounded-card border bg-surface p-4',
        boxed && (tone === 'danger' ? 'border-danger/40' : 'border-hairline'),
        className,
      )}
    >
      <p className="eyebrow">{label}</p>
      {/* A div, not a p, because the loading placeholder is itself a block. */}
      <div
        className={cn(
          'font-bold tabular-nums',
          boxed ? 'mt-2 text-3xl' : 'mt-0.5 text-2xl',
          tone === 'danger' && 'text-danger',
        )}
      >
        {loading ? <Skeleton className={cn('w-24', boxed ? 'h-9' : 'h-8')} /> : value}
      </div>
      {note ? <p className="mt-1 truncate text-xs text-ink-muted">{note}</p> : null}
    </div>
  );
}
