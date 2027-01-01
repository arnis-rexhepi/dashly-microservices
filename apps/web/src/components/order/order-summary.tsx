import type { OrderLine, Quote } from '@/lib/api/types';
import { formatMoney } from '@/lib/format/money';
import { cn } from '@/lib/utils';

/** One dish in an order summary. */
export interface SummaryLine {
  key: string;
  quantity: number;
  name: string;
  /** Price for all of this line, in cents. */
  total: number;
  notes?: string | null;
}

/** Turns a placed order's lines into summary rows. */
export function orderLines(items: OrderLine[]): SummaryLine[] {
  return items.map((line, index) => ({
    key: `${line.menuItemId}-${index}`,
    quantity: line.quantity,
    name: line.name,
    total: line.lineTotal,
    notes: line.notes,
  }));
}

/** The dishes of an order as "2× Qebapa  €8.00" rows, used at checkout, payment and tracking. */
export function OrderLines({
  lines,
  currency,
  className,
}: {
  lines: SummaryLine[];
  currency: string;
  className?: string;
}) {
  return (
    <ul className={cn('space-y-2 border-y border-hairline py-4 text-sm', className)}>
      {lines.map((line) => (
        <li key={line.key} className="flex justify-between gap-3">
          <span className="min-w-0">
            <span className="mr-2 text-xs font-semibold text-ink-muted tabular-nums">
              {line.quantity}×
            </span>
            {line.name}
            {line.notes ? (
              <span className="block pl-7 text-xs text-ink-muted italic">“{line.notes}”</span>
            ) : null}
          </span>
          <span className="shrink-0 tabular-nums">{formatMoney(line.total, currency)}</span>
        </li>
      ))}
    </ul>
  );
}

/** One label and amount in a totals list. */
export function SummaryRow({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex justify-between gap-3', className)}>
      <dt className={className ? undefined : 'text-ink-muted'}>{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

/** Subtotal, fees, discount and total, as a definition list. */
export function OrderTotals({
  totals,
}: {
  totals: Pick<
    Quote,
    'subtotal' | 'deliveryFee' | 'serviceFee' | 'discount' | 'total' | 'currency'
  >;
}) {
  const money = (value: number) => formatMoney(value, totals.currency);
  return (
    <dl className="space-y-1.5 text-sm">
      <SummaryRow label="Subtotal">{money(totals.subtotal)}</SummaryRow>
      <SummaryRow label="Delivery">
        {totals.deliveryFee === 0 ? 'Free' : money(totals.deliveryFee)}
      </SummaryRow>
      <SummaryRow label="Service fee">{money(totals.serviceFee)}</SummaryRow>
      {totals.discount > 0 ? (
        <SummaryRow label="Discount" className="text-success">
          −{money(totals.discount)}
        </SummaryRow>
      ) : null}
      <div className="flex items-baseline justify-between border-t border-hairline pt-3 font-semibold">
        <dt>Total</dt>
        <dd className="text-xl font-bold tabular-nums">{money(totals.total)}</dd>
      </div>
    </dl>
  );
}
