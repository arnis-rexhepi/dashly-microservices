'use client';

import type { LucideIcon } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { cn } from '@/lib/utils';

export type RadioCardOption<T extends string> = {
  value: T;
  title: string;
  detail?: string;
  icon?: LucideIcon;
};

/**
 * A list of options where exactly one is picked, shown as tappable cards. Used
 * for the account type at sign-up and the reason for rejecting an order.
 */
export function RadioCards<T extends string>({
  label,
  value,
  onValueChange,
  options,
  className,
}: {
  /** Read by screen readers as the group's name. */
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  options: readonly RadioCardOption<T>[];
  className?: string;
}) {
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      aria-label={label}
      className={cn('grid gap-2', className)}
    >
      {options.map((option) => {
        const Icon = option.icon;
        const checked = value === option.value;
        return (
          <RadioGroup.Item
            key={option.value}
            value={option.value}
            className={cn(
              'flex min-h-control items-center gap-3 rounded-input border bg-surface px-3.5 py-2.5 text-left transition-colors duration-150',
              checked ? 'border-ink ring-1 ring-ink' : 'border-hairline-strong hover:border-ink/30',
            )}
          >
            {Icon ? (
              <span
                className={cn(
                  'grid size-9 shrink-0 place-items-center rounded-full',
                  checked ? 'bg-brand-strong text-white' : 'bg-sunken text-ink',
                )}
              >
                <Icon className="size-4 stroke-[1.75]" aria-hidden="true" />
              </span>
            ) : null}
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">{option.title}</span>
              {option.detail ? (
                <span className="block text-xs text-ink-muted">{option.detail}</span>
              ) : null}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'grid size-4 shrink-0 place-items-center rounded-full border',
                checked ? 'border-ink' : 'border-hairline-strong',
              )}
            >
              <RadioGroup.Indicator className="size-2 rounded-full bg-ink" />
            </span>
          </RadioGroup.Item>
        );
      })}
    </RadioGroup.Root>
  );
}
