import type { Metadata } from 'next';
import { OrderBoard } from '@/components/partner/order-board';

export const metadata: Metadata = { title: 'Orders' };

export default function PartnerHomePage() {
  return <OrderBoard />;
}
