'use client';

import { useLiveStatus } from '@/components/providers/live-provider';
import { cn } from '@/lib/utils';

/** "Live" when the socket is up; otherwise says we are polling instead. */
export function LiveIndicator({ pollSeconds }: { pollSeconds: number }) {
  const status = useLiveStatus();
  const live = status === 'open';
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted" aria-live="polite">
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 rounded-full',
          live ? 'animate-pulse-dot bg-success' : 'bg-warning',
        )}
      />
      {live ? 'Live' : `Reconnecting · refreshing every ${pollSeconds} s`}
    </span>
  );
}
