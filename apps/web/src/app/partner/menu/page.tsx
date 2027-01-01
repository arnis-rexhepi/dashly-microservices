import type { Metadata } from 'next';
import { MenuEditor } from '@/components/partner/menu-editor';

export const metadata: Metadata = { title: 'Menu' };

export default function MenuPage() {
  return <MenuEditor />;
}
