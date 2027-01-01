import type { Metadata } from 'next';
import { RequireRole } from '@/components/auth/require-role';
import { OrderHistory, OrderHistorySkeleton } from '@/components/order/order-history';

export const metadata: Metadata = { title: 'Your orders', robots: { index: false } };

export default function OrdersPage() {
  return (
    <RequireRole role="customer" fallback={<OrderHistorySkeleton />}>
      <OrderHistory />
    </RequireRole>
  );
}
