'use client';

import { RotateCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { errorMessage, isApiError } from '@/lib/api/errors';
import { cn } from '@/lib/utils';

/**
 * Shown when data could not be loaded. Includes the request id from the error
 * body so a support person can find the exact request in the logs and traces.
 */
export function ErrorState({
  error,
  title = 'We could not load this',
  onRetry,
  retrying = false,
  className,
  compact = false,
}: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  retrying?: boolean;
  className?: string;
  compact?: boolean;
}) {
  const requestId = isApiError(error) ? error.requestId : null;
  return (
    <div
      role="alert"
      className={cn(
        'rounded-card border border-hairline bg-surface',
        compact ? 'p-4' : 'px-6 py-10 sm:px-10',
        className,
      )}
    >
      <div
        className={cn(
          'flex gap-4',
          compact ? 'items-start' : 'flex-col sm:flex-row sm:items-start',
        )}
      >
        <div
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-danger-soft text-base font-semibold text-danger"
        >
          !
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold">{title}</p>
          <p className="mt-1 text-sm text-ink-muted">{errorMessage(error)}</p>
          {requestId ? (
            <p className="mt-3 text-xs text-ink-muted">
              Reference{' '}
              <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-xs text-ink select-all">
                {requestId}
              </code>
            </p>
          ) : null}
          {onRetry ? (
            <Button
              variant="secondary"
              size="sm"
              className="mt-4"
              onClick={onRetry}
              loading={retrying}
            >
              {retrying ? null : <RotateCw />}
              Try again
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Shown when a list is empty; always offers the next sensible step. */
export function EmptyState({
  title,
  description,
  action,
  illustration,
  className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  illustration?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-card border border-dashed border-hairline-strong px-6 py-12 text-center',
        className,
      )}
    >
      {illustration ? <div className="mb-4 flex justify-center">{illustration}</div> : null}
      <p className="text-lg font-semibold">{title}</p>
      {description ? (
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-muted">{description}</p>
      ) : null}
      {action ? <div className="mt-5 flex justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/** A plate-and-fork line drawing used by empty states. */
export function PlateMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 40"
      className={cn('h-10 w-16 text-ink-faint', className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <circle cx="32" cy="20" r="15" />
      <circle cx="32" cy="20" r="9" strokeDasharray="2 3" />
      <path
        d="M8 6v10a3 3 0 0 0 3 3v15M5 6v8M11 6v8M56 6c-3 2-4 7-4 12h4v16"
        strokeLinecap="round"
      />
    </svg>
  );
}
