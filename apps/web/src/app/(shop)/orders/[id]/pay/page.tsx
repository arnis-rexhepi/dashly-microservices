import type { Metadata } from 'next';
import { RequireRole } from '@/components/auth/require-role';
import { PaymentSkeleton, PaymentView } from '@/components/payment/payment-view';

export const metadata: Metadata = { title: 'Payment', robots: { index: false } };

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireRole role="customer" fallback={<PaymentSkeleton />}>
      <PaymentView orderId={id} />
    </RequireRole>
  );
}
