import type { Metadata } from 'next';
import { PartnerShell } from '@/components/partner/partner-shell';

export const metadata: Metadata = {
  title: { default: 'Partner', template: '%s · Dashly Partner' },
  robots: { index: false },
};

export default function PartnerLayout({ children }: { children: React.ReactNode }) {
  return <PartnerShell>{children}</PartnerShell>;
}
