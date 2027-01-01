import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  [
    'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap',
    'transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-snappy)] select-none',
    'active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50',
    '[&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]',
  ],
  {
    variants: {
      variant: {
        // A disabled main action turns neutral grey instead of washed-out red; while it
        // is loading it keeps its colour so the spinner reads as progress.
        primary:
          'bg-brand-strong text-white hover:bg-brand-hover disabled:not-aria-busy:bg-sunken disabled:not-aria-busy:text-ink-faint disabled:not-aria-busy:opacity-100',
        secondary:
          'border border-hairline-strong bg-surface text-ink hover:border-ink/25 hover:bg-sunken',
        ghost: 'text-ink hover:bg-sunken',
        ink: 'bg-ink text-white hover:bg-ink/85',
        danger: 'bg-danger text-white hover:bg-danger/90',
        'danger-outline': 'border border-danger/30 bg-surface text-danger hover:bg-danger-soft',
        link: 'rounded-none text-brand-ink underline-offset-4 hover:underline active:scale-100',
      },
      // Heights match the fields (see the control sizes in globals.css), so a
      // button next to an input lines up exactly.
      size: {
        sm: 'h-control-sm px-3.5 text-caption',
        md: 'h-control px-4.5 text-sm',
        lg: 'h-control-lg px-6 text-md [&_svg]:size-5',
        icon: 'size-control',
        'icon-sm': 'size-control-sm',
      },
    },
    // Size classes come after variant classes, so a link would otherwise pick up
    // a button's height and padding.
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0' }],
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    /** Render the child element (for example a Link) with button styles. */
    asChild?: boolean;
    loading?: boolean;
  };

/** The one button used across the app. */
export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  type,
  ...props
}: ButtonProps) {
  const Component = asChild ? Slot.Root : 'button';
  return (
    <Component
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={asChild ? undefined : disabled || loading}
      aria-busy={loading || undefined}
      type={asChild ? undefined : (type ?? 'button')}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading ? <Spinner /> : null}
          {children}
        </>
      )}
    </Component>
  );
}

/** A small inline spinner that inherits the text colour. */
function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cn('size-4 animate-spin', className)}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
