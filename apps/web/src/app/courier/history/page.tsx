import type { Metadata } from 'next';
import { CourierHistory } from '@/components/courier/courier-history';

export const metadata: Metadata = { title: 'History' };

export default function CourierHistoryPage() {
  return <CourierHistory />;
}
