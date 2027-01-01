'use client';

import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MAX_QUANTITY } from '@/lib/cart/cart-rules';
import { cn } from '@/lib/utils';

/**
 * − 2 + control, as tall as a small or normal button. Going below `min` is left
 * to the caller (for example to remove a line).
 */
export function QuantityStepper({
  value,
  onChange,
  min = 1,
  label,
  size = 'sm',
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  label: string;
  size?: 'sm' | 'md';
}) {
  const step = cn('text-ink', size === 'sm' ? 'size-8' : 'size-10');
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        'inline-flex items-center rounded-full border border-hairline-strong bg-surface px-0.5',
        size === 'sm' ? 'h-control-sm' : 'h-control',
      )}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        className={step}
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        aria-label="One less"
      >
        <Minus />
      </Button>
      <span className="min-w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className={step}
        onClick={() => onChange(value + 1)}
        disabled={value >= MAX_QUANTITY}
        aria-label="One more"
      >
        <Plus />
      </Button>
    </div>
  );
}
