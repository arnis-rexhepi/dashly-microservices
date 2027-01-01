import { StatusChip } from '@/components/ui/chip';
import type { OrderStatus } from '@/lib/api/types';
import { ORDER_STATUS, isOrderActive } from '@/lib/orders/status';

export function OrderStatusChip({ status }: { status: OrderStatus }) {
  const meta = ORDER_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return (
    <StatusChip tone={meta.tone} pulse={isOrderActive(status) && status !== 'pending_payment'}>
      {meta.label}
    </StatusChip>
  );
}
