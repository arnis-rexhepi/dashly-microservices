'use client';

import { Switch as SwitchPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Switch({
  className,
  size = 'md',
  ...props
}: ComponentProps<typeof SwitchPrimitive.Root> & { size?: 'md' | 'lg' }) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        'peer relative inline-flex shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-150',
        'bg-hairline-strong data-[state=checked]:bg-success disabled:cursor-not-allowed disabled:opacity-50',
        size === 'md' ? 'h-6 w-10' : 'h-8 w-14',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'pointer-events-none block rounded-full bg-white ring-1 ring-ink/10 transition-transform duration-150',
          size === 'md'
            ? 'size-5 translate-x-0.5 data-[state=checked]:translate-x-4.5'
            : 'size-7 translate-x-0.5 data-[state=checked]:translate-x-6.5',
        )}
      />
    </SwitchPrimitive.Root>
  );
}
