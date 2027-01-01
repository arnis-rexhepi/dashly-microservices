import type { ComponentProps } from 'react';
import type { Tone } from '@/lib/orders/status';
import { cn } from '@/lib/utils';

const toneClasses: Record<Tone, { chip: string; dot: string }> = {
  neutral: { chip: 'bg-sunken text-ink', dot: 'bg-ink-muted' },
  progress: { chip: 'bg-info-soft text-info', dot: 'bg-info' },
  attention: { chip: 'bg-warning-soft text-warning-ink', dot: 'bg-warning' },
  success: { chip: 'bg-success-soft text-success-ink', dot: 'bg-success' },
  danger: { chip: 'bg-danger-soft text-danger', dot: 'bg-danger' },
};

/** A rounded status label with a coloured dot. */
export function StatusChip({
  tone,
  children,
  className,
  pulse = false,
}: {
  tone: Tone;
  children: React.ReactNode;
  className?: string;
  pulse?: boolean;
}) {
  const classes = toneClasses[tone];
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap',
        classes.chip,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 rounded-full', classes.dot, pulse && 'animate-pulse-dot')}
      />
      {children}
    </span>
  );
}

const tagTones = {
  neutral: 'bg-sunken text-ink-muted',
  brand: 'bg-brand-soft text-brand-ink',
  success: 'bg-success-soft text-success-ink',
  attention: 'bg-warning-soft text-warning-ink',
  ink: 'bg-ink text-white',
  // For badges that sit on top of a photo.
  photo: 'bg-surface/95 text-ink shadow-card backdrop-blur-sm',
} as const;

/** A small label pill, for menu tags, cuisines and badges on photos. */
export function Tag({
  tone = 'neutral',
  size = 'sm',
  className,
  ...props
}: ComponentProps<'span'> & { tone?: keyof typeof tagTones; size?: 'sm' | 'md' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full font-semibold whitespace-nowrap [&_svg]:shrink-0',
        size === 'sm' ? 'h-6 px-2.5 text-xs [&_svg]:size-3.5' : 'h-8 px-3.5 text-sm [&_svg]:size-4',
        tagTones[tone],
        className,
      )}
      {...props}
    />
  );
}

/** A small round number, such as the items in the bag or new orders waiting. */
export function CountBadge({
  count,
  tone = 'brand',
  className,
}: {
  count: number;
  tone?: 'brand' | 'muted' | 'light';
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums',
        tone === 'brand' && 'bg-brand-strong text-white',
        tone === 'muted' && 'bg-surface text-ink-muted',
        tone === 'light' && 'bg-white/20 text-white',
        className,
      )}
    >
      {count}
    </span>
  );
}

/**
 * A pill that turns on and off, for filters such as "Open now" or a status.
 * It is a real toggle button, so screen readers hear whether it is on.
 */
export function FilterChip({
  pressed,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'type'> & { pressed: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        'inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition-colors duration-150',
        '[&_svg]:size-4 [&_svg]:shrink-0',
        pressed
          ? 'border-ink bg-ink text-white'
          : 'border-hairline-strong bg-surface text-ink hover:border-ink/25 hover:bg-sunken',
        className,
      )}
      {...props}
    />
  );
}
