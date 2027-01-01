import type { Metadata } from 'next';
import { AdminMessaging } from '@/components/admin/admin-messaging';

export const metadata: Metadata = { title: 'Messaging' };

export default function AdminMessagingPage() {
  return <AdminMessaging />;
}
