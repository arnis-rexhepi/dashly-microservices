import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const WIDTHS = {
  /** Lists and single forms: orders, deliveries. */
  narrow: 'max-w-3xl',
  /** Partner tools with a form or table: menu, settings, history. */
  default: 'max-w-5xl',
  /** A main column with a summary beside it: checkout and payment. */
  wide: 'max-w-6xl',
  /** Boards and consoles that use the whole screen. */
  full: 'max-w-app',
} as const;

/** The content area of a page, with the shared side padding and one of four widths. */
export function Page({
  width = 'default',
  className,
  children,
}: {
  width?: keyof typeof WIDTHS;
  className?: string;
  children: ReactNode;
}) {
  return (
    // w-full so the page keeps its width even inside a flex layout that would
    // otherwise shrink it to fit its content.
    <div className={cn('mx-auto w-full px-4 py-8 sm:px-6 sm:py-10', WIDTHS[width], className)}>
      {children}
    </div>
  );
}

/** The one size and weight for a page's main heading. */
export const PAGE_TITLE_CLASS = 'text-3xl font-bold sm:text-4xl';

/** A page's title row: an optional eyebrow, the heading, a line under it and actions on the right. */
export function PageHeader({
  title,
  eyebrow,
  badge,
  description,
  actions,
  className,
  id,
}: {
  title: ReactNode;
  /** A short line above the title, such as "Checkout". */
  eyebrow?: ReactNode;
  /** Shown beside the title, such as the live indicator. */
  badge?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  /** Id for the heading, for sections labelled by it. */
  id?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-x-6 gap-y-4', className)}>
      <div className="min-w-0">
        {eyebrow ? <p className="eyebrow mb-2">{eyebrow}</p> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h1 id={id} className={PAGE_TITLE_CLASS}>
            {title}
          </h1>
          {badge}
        </div>
        {description ? <p className="mt-2 max-w-xl text-md text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/**
 * A centred message that fills the page: not found, something broke, or the
 * wrong area for this account. Always offers a way forward in `actions`.
 */
export function MessagePage({
  eyebrow,
  title,
  children,
  actions,
  top,
  fullScreen = false,
}: {
  eyebrow: string;
  title: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  /** Shown above the eyebrow, such as the logo on a page without a header. */
  top?: ReactNode;
  /** Fill the whole window, for pages rendered without the site header. */
  fullScreen?: boolean;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex max-w-xl flex-col items-center justify-center px-4 py-20 text-center',
        fullScreen ? 'min-h-dvh' : 'min-h-[60dvh]',
      )}
    >
      {top ? <div className="mb-12">{top}</div> : null}
      <p className="eyebrow">{eyebrow}</p>
      <h1 className={cn('mt-3', PAGE_TITLE_CLASS)}>{title}</h1>
      <div className="mt-3 max-w-md text-md text-ink-muted">{children}</div>
      <div className="mt-8 flex flex-wrap justify-center gap-3">{actions}</div>
    </div>
  );
}
