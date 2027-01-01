import type { Metadata } from 'next';
import { RequireRole } from '@/components/auth/require-role';
import { CheckoutSkeleton, CheckoutView } from '@/components/checkout/checkout-view';

export const metadata: Metadata = { title: 'Checkout', robots: { index: false } };

export default function CheckoutPage() {
  return (
    <RequireRole role="customer" fallback={<CheckoutSkeleton />}>
      <CheckoutView />
    </RequireRole>
  );
}
