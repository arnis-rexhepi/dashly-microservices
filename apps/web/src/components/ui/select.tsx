'use client';

import { Check, ChevronDown } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { fieldBase, fieldHeight, type FieldSize } from './input';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

type TriggerProps = Omit<ComponentProps<typeof SelectPrimitive.Trigger>, 'children' | 'value'>;

/**
 * A dropdown that looks like our fields and opens a branded list. Radix keeps it
 * usable by keyboard and screen readers, and it can be labelled with `<label htmlFor>`.
 */
export function Select({
  options,
  value,
  onValueChange,
  placeholder,
  name,
  disabled,
  size = 'md',
  align = 'start',
  className,
  ...triggerProps
}: TriggerProps & {
  options: readonly SelectOption[];
  value?: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  name?: string;
  size?: FieldSize;
  /** Which edge of the field the list lines up with; use `end` near the right edge. */
  align?: 'start' | 'end';
}) {
  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      name={name}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        className={cn(
          fieldBase,
          fieldHeight[size],
          'group flex cursor-pointer items-center justify-between gap-2 pr-3 pl-4 text-left',
          'data-placeholder:text-ink-faint data-[state=open]:border-ink',
          className,
        )}
        {...triggerProps}
      >
        <span className="truncate">
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 stroke-2 text-ink-muted transition-transform duration-150 group-data-[state=open]:rotate-180"
          />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        {/* "popper" opens the list under the field, at least as wide as it. */}
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          align={align}
          className={cn(
            'z-50 min-w-(--radix-select-trigger-width) overflow-hidden rounded-card border border-hairline bg-surface shadow-float',
            // Long lists, like times of day, scroll inside a list no taller than 20rem.
            'max-h-[min(20rem,var(--radix-select-content-available-height))] origin-(--radix-select-content-transform-origin) data-[state=open]:animate-pop-in',
          )}
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className={cn(
                  'relative flex h-9 cursor-pointer items-center rounded-input pr-9 pl-3 text-sm text-ink outline-none select-none',
                  'data-highlighted:bg-sunken data-[state=checked]:font-semibold',
                  'data-disabled:cursor-not-allowed data-disabled:text-ink-faint',
                )}
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-3 inline-flex">
                  <Check aria-hidden="true" className="size-4 stroke-[2.5] text-brand" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
