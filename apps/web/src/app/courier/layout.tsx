import type { Metadata, Viewport } from 'next';
import { CourierShell } from '@/components/courier/courier-shell';
import { COLORS } from '@/lib/colors';

export const metadata: Metadata = {
  title: { default: 'Courier', template: '%s · Dashly Courier' },
  robots: { index: false },
};
export const viewport: Viewport = { themeColor: COLORS.ink };

export default function CourierLayout({ children }: { children: React.ReactNode }) {
  return <CourierShell>{children}</CourierShell>;
}
