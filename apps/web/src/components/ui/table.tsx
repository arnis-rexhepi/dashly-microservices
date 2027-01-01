import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One column heading. `align: 'right'` is for money and counts. */
export interface TableColumn {
  label: string;
  align?: 'left' | 'right';
  /** Keep the heading for screen readers only, for a column of buttons. */
  hideLabel?: boolean;
}

/**
 * A bordered table that scrolls sideways on small screens instead of squeezing
 * its columns. Rows go in `children`, built from `Td` cells.
 */
export function DataTable({
  columns,
  minWidth = 'min-w-160',
  dimmed = false,
  framed = true,
  caption,
  children,
}: {
  columns: TableColumn[];
  /** The narrowest the table may get before it scrolls, as a Tailwind class. */
  minWidth?: string;
  /** Fades the rows while newer data is loading. */
  dimmed?: boolean;
  /** Draw the card border; turn off when the table already sits in a panel. */
  framed?: boolean;
  /** Read by screen readers to name the table. */
  caption?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'overflow-x-auto transition-opacity',
        framed && 'rounded-card border border-hairline bg-surface',
        dimmed && 'opacity-60',
      )}
    >
      <table className={cn('w-full text-sm', minWidth)}>
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead>
          <tr className="border-b border-hairline text-left">
            {columns.map((column) => (
              <th
                key={column.label}
                scope="col"
                className={cn('eyebrow px-4 py-3', column.align === 'right' && 'text-right')}
              >
                {column.hideLabel ? <span className="sr-only">{column.label}</span> : column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">{children}</tbody>
      </table>
    </div>
  );
}

/** A table cell with the shared padding. */
export function Td({
  align,
  className,
  ...props
}: ComponentProps<'td'> & { align?: 'left' | 'right' }) {
  return (
    <td
      className={cn('px-4 py-3', align === 'right' && 'text-right tabular-nums', className)}
      {...props}
    />
  );
}
