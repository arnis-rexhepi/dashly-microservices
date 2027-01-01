'use client';

import { RequireRole } from '@/components/auth/require-role';
import { StaffHeader, StaffHeaderSkeleton } from '@/components/layout/staff-header';
import { LoadingRegion, Skeleton } from '@/components/ui/skeleton';

const NAV = [
  { href: '/courier', label: 'Today', exact: true },
  { href: '/courier/history', label: 'History' },
];

/** Frame of the courier area. */
export function CourierShell({ children }: { children: React.ReactNode }) {
  return (
    <RequireRole
      role="courier"
      fallback={
        <LoadingRegion className="flex min-h-dvh flex-col">
          <StaffHeaderSkeleton />
          <Skeleton className="flex-1 rounded-none" />
        </LoadingRegion>
      }
    >
      {/* The map fills whatever height the header leaves, whether it takes one row or two. */}
      <div className="flex min-h-dvh flex-col">
        <StaffHeader area="Courier" homeHref="/courier" nav={NAV} />
        <main id="main" className="flex flex-1 flex-col">
          {children}
        </main>
      </div>
    </RequireRole>
  );
}
