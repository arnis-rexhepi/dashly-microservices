import { AlertTriangle, CircleAlert } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const tones = {
  danger: { box: 'border-danger/20 bg-danger-soft text-danger', Icon: CircleAlert },
  warning: { box: 'border-warning/25 bg-warning-soft text-warning-ink', Icon: AlertTriangle },
} as const;

/**
 * An inline message box for a problem the user should read before going on,
 * such as a failed payment or a closed kitchen.
 */
export function Alert({
  tone = 'danger',
  className,
  children,
  ...props
}: ComponentProps<'div'> & { tone?: keyof typeof tones }) {
  const { box, Icon } = tones[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex gap-2.5 rounded-input border px-3.5 py-3 text-sm', box, className)}
      {...props}
    >
      <Icon className="mt-0.5 size-4 shrink-0 stroke-[2]" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
