import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

// Phones get 16px text in fields: iOS Safari zooms into any field with smaller text.
export const fieldBase = [
  'w-full border border-hairline-strong bg-surface text-ink',
  'placeholder:text-ink-faint transition-colors duration-150',
  'hover:border-ink/25 focus-visible:border-ink focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ink/8',
  'disabled:cursor-not-allowed disabled:bg-sunken disabled:text-ink-muted',
  'aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/20',
];

/** Field heights match the button sizes, so a field and a button in one row line up. */
export type FieldSize = 'sm' | 'md' | 'lg';

// Single-line fields are pills, like the buttons beside them.
export const fieldHeight: Record<FieldSize, string> = {
  sm: 'h-control-sm rounded-full text-base sm:text-caption',
  md: 'h-control rounded-full text-base sm:text-sm',
  lg: 'h-control-lg rounded-full text-base',
};

/** A text field. */
export function Input({
  className,
  type = 'text',
  size = 'md',
  ...props
}: Omit<ComponentProps<'input'>, 'size'> & { size?: FieldSize }) {
  return (
    <input type={type} className={cn(fieldBase, fieldHeight[size], 'px-4', className)} {...props} />
  );
}

/** A multi-line text field. */
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        fieldBase,
        'min-h-24 resize-y rounded-input px-4 py-2.5 text-base sm:text-sm',
        className,
      )}
      {...props}
    />
  );
}
