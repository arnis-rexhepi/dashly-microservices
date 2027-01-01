'use client';

import { ToggleGroup } from 'radix-ui';
import { cn } from '@/lib/utils';

/**
 * A row of buttons where exactly one is chosen, such as prep time 10/15/20 min.
 * Built on Radix ToggleGroup so arrow keys move between options. It is as tall as
 * a field, so it lines up with inputs placed next to it.
 */
export function SegmentedControl<T extends string>({
  value,
  onValueChange,
  options,
  label,
  size = 'md',
  className,
  'aria-describedby': describedByIds,
}: {
  value: T;
  onValueChange: (value: T) => void;
  options: { value: T; label: React.ReactNode }[];
  label: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  'aria-describedby'?: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next as T);
      }}
      aria-label={label}
      aria-describedby={describedByIds}
      className={cn(
        'inline-flex items-stretch gap-1 rounded-full bg-sunken p-1',
        size === 'sm' && 'h-control-sm',
        size === 'md' && 'h-control',
        size === 'lg' && 'h-control-lg',
        className,
      )}
    >
      {options.map((option) => (
        <ToggleGroup.Item
          key={option.value}
          value={option.value}
          className={cn(
            'flex-1 rounded-full px-4 font-semibold whitespace-nowrap text-ink-muted tabular-nums transition-colors duration-150',
            'hover:text-ink data-[state=on]:bg-surface data-[state=on]:text-ink data-[state=on]:shadow-card',
            size === 'lg' ? 'text-base' : 'text-sm',
          )}
        >
          {option.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
