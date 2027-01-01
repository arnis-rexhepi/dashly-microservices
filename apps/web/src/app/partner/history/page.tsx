import type { Metadata } from 'next';
import { PartnerHistory } from '@/components/partner/partner-history';

export const metadata: Metadata = { title: 'Order history' };

export default function HistoryPage() {
  return <PartnerHistory />;
}
