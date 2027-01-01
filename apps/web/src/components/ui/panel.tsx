import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A titled card for dashboards. It clips its content to the rounded corners, so a
 * table, grid or map inside can run edge to edge without covering the border, and
 * its header has a fixed height, so panels side by side line up whatever their
 * header holds.
 */
export function Panel({
  title,
  action,
  className,
  children,
}: {
  title: string;
  /** A small control or note on the right of the header. Use size="sm" buttons. */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex flex-col overflow-hidden rounded-card border border-hairline bg-surface',
        className,
      )}
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-hairline px-4">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
