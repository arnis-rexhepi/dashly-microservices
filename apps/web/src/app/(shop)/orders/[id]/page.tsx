import type { Metadata } from 'next';
import { RequireRole } from '@/components/auth/require-role';
import { TrackingSkeleton, TrackingView } from '@/components/order/tracking-view';

export const metadata: Metadata = { title: 'Track your order', robots: { index: false } };

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole role="customer" fallback={<TrackingSkeleton />}>
      <TrackingView orderId={id} />
    </RequireRole>
  );
}
