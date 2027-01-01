import { cn } from '@/lib/utils';

/**
 * The Dashly mark: a tomato dot racing forward with three speed lines.
 * It has no background tile, so it sits on white and on the dark headers alike.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7', className)} aria-hidden="true">
      <path d="M3 11h8M1 16h9M3 21h8" stroke="#E8412C" strokeWidth="3" strokeLinecap="round" />
      <circle cx="21.5" cy="16" r="8.5" fill="#E8412C" />
      <circle cx="21.5" cy="16" r="3" fill="#FFFFFF" />
    </svg>
  );
}

/** Mark plus the "dashly." wordmark. `tone="light"` is for dark backgrounds. */
export function Logo({
  className,
  tone = 'dark',
  suffix,
}: {
  className?: string;
  tone?: 'dark' | 'light';
  suffix?: string;
}) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <LogoMark />
      <span
        className={cn(
          'text-2xl leading-none font-bold tracking-tight',
          tone === 'light' ? 'text-white' : 'text-ink',
        )}
      >
        dashly<span className="text-brand">.</span>
      </span>
      {suffix ? (
        <span
          className={cn(
            'ml-2 rounded-full border px-2 py-0.5 text-xs font-semibold',
            tone === 'light'
              ? 'border-white/25 text-white/80'
              : 'border-hairline-strong text-ink-muted',
          )}
        >
          {suffix}
        </span>
      ) : null}
    </span>
  );
}
