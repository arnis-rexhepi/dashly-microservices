import type { Metadata, Viewport } from 'next';
import { Figtree } from 'next/font/google';
import { connection } from 'next/server';
import { AppProviders } from '@/components/providers/app-providers';
import { readPublicRuntimeConfig } from '@/lib/config/runtime';
import './globals.css';
import { COLORS } from '@/lib/colors';

// One family for headlines and text. latin-ext covers the Albanian letters
// (ë, ç) in dish and street names.
const figtree = Figtree({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-figtree',
  display: 'swap',
});

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const siteUrl = process.env['PUBLIC_WEB_URL'] ?? 'http://localhost:3000';
  return {
    metadataBase: new URL(siteUrl),
    title: { default: 'Dashly · Food delivery in Prishtina', template: '%s · Dashly' },
    description:
      'Order from Prishtina kitchens, from grills off the square to bakeries in Dardania, and follow your courier live on the map.',
    applicationName: 'Dashly',
    openGraph: {
      type: 'website',
      siteName: 'Dashly',
      locale: 'en_GB',
      title: 'Dashly · Food delivery in Prishtina',
      description: 'Prishtina kitchens, delivered by local couriers and tracked live.',
    },
  };
}

export const viewport: Viewport = {
  themeColor: COLORS.white,
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Read settings per request so one built image works in every environment.
  await connection();
  const config = readPublicRuntimeConfig();

  return (
    <html lang="en" className={figtree.variable}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-100 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-white"
        >
          Skip to content
        </a>
        <AppProviders config={config}>{children}</AppProviders>
      </body>
    </html>
  );
}
