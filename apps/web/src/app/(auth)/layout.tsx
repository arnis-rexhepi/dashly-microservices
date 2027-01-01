import Image from 'next/image';
import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { CourierTeaser } from '@/components/brand/courier-teaser';
import { Tag } from '@/components/ui/chip';

/** Sign-in and sign-up: the form on the left, a food photo with a live order card on the right. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-5 py-6 sm:px-10">
        <Link href="/" aria-label="Dashly home" className="self-start rounded-md">
          <Logo />
        </Link>
        <main id="main" className="flex flex-1 items-center py-10">
          <div className="mx-auto w-full max-w-sm">{children}</div>
        </main>
        <p className="text-xs text-ink-muted">Payments run in test mode during the preview.</p>
      </div>
      <PhotoPanel />
    </div>
  );
}

function PhotoPanel() {
  return (
    <aside
      aria-hidden="true"
      className="relative hidden overflow-hidden bg-ink lg:m-3 lg:block lg:rounded-hero"
    >
      <Image
        src="/images/restaurants/zgara-27.jpg"
        alt=""
        fill
        priority
        sizes="55vw"
        className="object-cover"
      />
      <div className="absolute inset-0 bg-linear-to-b from-ink/15 via-transparent via-35% to-ink/85" />

      <CourierTeaser minutes={6} progress={2 / 3} className="absolute top-8 right-8 w-80" />

      <div className="absolute inset-x-0 bottom-0 p-10 text-white xl:p-12">
        <p className="max-w-md text-4xl font-bold">
          From the grill to your door. <span className="text-brand">Live on the map.</span>
        </p>
        <ul className="mt-6 flex flex-wrap gap-2 text-sm font-semibold">
          {['15 kitchens in Prishtina', 'Couriers who know the city', 'Track every minute'].map(
            (point) => (
              <li key={point}>
                <Tag size="md" className="bg-white/15 text-white backdrop-blur-md">
                  {point}
                </Tag>
              </li>
            ),
          )}
        </ul>
      </div>
    </aside>
  );
}
