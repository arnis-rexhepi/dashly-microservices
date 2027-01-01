import type { Metadata } from 'next';
import { PartnerSettings } from '@/components/partner/partner-settings';

export const metadata: Metadata = { title: 'Settings' };

export default function SettingsPage() {
  return <PartnerSettings />;
}
